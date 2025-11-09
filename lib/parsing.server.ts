import { getSupabaseAdmin } from '@/utils/supabase-admin';

const adminClient = getSupabaseAdmin();


export interface ParseResult {
  text: string;
  source: 'pdf-parse' | 'mammoth' | 'pptx' | 'plain' | 'vision-image' | 'vision-pdf' | 'tesseract-image' | 'vision-pdf-async';
  meta?: Record<string, unknown>;
}

export async function downloadDocumentBytes(storagePath: string): Promise<{ bytes: Buffer; mimeType: string; size: number } | null> {
  // Try direct download with retries. If the download returns empty, fall back
  // to a signed URL fetch which is more robust across environments.
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const { data, error } = await adminClient.storage
        .from('documents')
        .download(storagePath);
      if (error) {
        console.warn(`[Parsing] download attempt ${attempt} failed for ${storagePath}:`, error.message || error);
      } else if (data) {
        try {
          // Handle several possible shapes returned by Supabase client depending on runtime
          let bytes: Buffer | null = null;
          // Blob-like with arrayBuffer()
          if (typeof (data as any).arrayBuffer === 'function') {
            const arrayBuffer = await (data as any).arrayBuffer();
            bytes = Buffer.from(arrayBuffer);
          } else if (Buffer.isBuffer(data)) {
            bytes = data as Buffer;
          } else if (data instanceof Uint8Array) {
            bytes = Buffer.from(data as Uint8Array);
          } else if (typeof (data as any).stream === 'function' || (data as any).readable === true) {
            // Node Readable stream: consume
            const stream = (data as any).stream ? (data as any).stream() : data as any;
            const chunks: Buffer[] = [];
            for await (const chunk of stream) {
              chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
            }
            bytes = Buffer.concat(chunks);
          } else if (typeof (data as any).pipe === 'function') {
            // older Node Readable
            bytes = await new Promise<Buffer>((resolve, reject) => {
              const bufs: Buffer[] = [];
              (data as any)
                .on('data', (c: any) => bufs.push(Buffer.isBuffer(c) ? c : Buffer.from(c)))
                .on('end', () => resolve(Buffer.concat(bufs)))
                .on('error', reject);
            });
          } else {
            // Attempt generic conversion
            try {
              const asStr = String(data);
              if (asStr.length > 0) bytes = Buffer.from(asStr);
            } catch {}
          }

          if (bytes && bytes.length > 0) {
            const mimeType = guessMimeType(storagePath);
            return { bytes, mimeType, size: bytes.length };
          }
          console.warn(`[Parsing] download attempt ${attempt} returned empty buffer for ${storagePath}`);
        } catch (convErr) {
          console.warn(`[Parsing] download attempt ${attempt} conversion failed for ${storagePath}:`, convErr);
        }
      }
    } catch (err) {
      console.warn(`[Parsing] download attempt ${attempt} threw for ${storagePath}:`, err);
    }
    // small backoff
    await new Promise((r) => setTimeout(r, 300 * attempt));
  }

  // Fallback: try creating a signed URL and fetch the file directly
  try {
    const signed = await adminClient.storage
      .from('documents')
      .createSignedUrl(storagePath, 60);
    // Supabase client may return { signedUrl: '...' } or { data: { signedUrl: '...' } }
    const signedUrl = (signed as any)?.signedUrl || (signed as any)?.data?.signedUrl || null;
    if (signedUrl) {
      try {
        const res = await fetch(signedUrl);
        if (res.ok) {
          const arrayBuffer = await res.arrayBuffer();
          const bytes = Buffer.from(arrayBuffer);
          if (bytes && bytes.length > 0) {
            const mimeType = guessMimeType(storagePath);
            return { bytes, mimeType, size: bytes.length };
          }
          console.warn('[Parsing] Signed URL fetch returned empty body for', storagePath);
        } else {
          console.warn('[Parsing] Signed URL fetch failed', res.status, await res.text().catch(() => '')); 
        }
      } catch (fetchErr) {
        console.warn('[Parsing] Signed URL fetch error for', storagePath, fetchErr);
      }
    } else {
      console.warn('[Parsing] createSignedUrl did not return a URL for', storagePath);
    }
  } catch (signedErr) {
    console.warn('[Parsing] createSignedUrl failed for', storagePath, signedErr);
  }

  console.error('[Parsing] Failed to download file from storage after retries:', storagePath);
  return null;
}

function guessMimeType(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.txt')) return 'text/plain';
  if (lower.endsWith('.docx')) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (lower.endsWith('.pptx')) return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.tiff') || lower.endsWith('.tif')) return 'image/tiff';
  return 'application/octet-stream';
}

export async function extractTextFromPDF(bytes: Buffer): Promise<ParseResult | null> {
  try {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    // Ensure fake worker dynamic import resolves to a valid module specifier in Next.js
    (pdfjs as unknown as { GlobalWorkerOptions: { workerSrc: string } }).GlobalWorkerOptions.workerSrc = 'pdfjs-dist/legacy/build/pdf.worker.mjs';
    type PdfGetDocument = (src: { data: Uint8Array; disableWorker?: boolean }) => { promise: Promise<PdfDocument> };
    interface PdfDocument {
      numPages: number;
      getPage(n: number): Promise<PdfPage>;
    }
    interface PdfPage {
      getTextContent(): Promise<{ items: Array<{ str?: string }> }>;
    }
    const getDocument = (pdfjs as unknown as { getDocument: PdfGetDocument }).getDocument;
    const uint8 = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const loadingTask = getDocument({ data: uint8, disableWorker: true });
    const doc = await loadingTask.promise;
    const numPages: number = doc.numPages;
    const pageTexts: string[] = [];
    for (let pageNum = 1; pageNum <= numPages; pageNum++) {
      const page = await doc.getPage(pageNum);
      const content = await page.getTextContent();
      const strings = (content.items || []).map((item) => item.str || '');
      pageTexts.push(strings.join(' '));
      // Yield occasionally for very large docs
      if (pageNum % 25 === 0) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    const text = pageTexts.join('\n\n').trim();
    if (text.length > 0) {
      return { text, source: 'pdf-parse', meta: { nPages: numPages } };
    }
    return null;
  } catch (err) {
    console.error('[Parsing] PDF parse failed:', err);
    return null;
  }
}

export async function extractTextFromDocx(bytes: Buffer): Promise<ParseResult | null> {
  try {
    const mammoth = await import('mammoth');
    const { value } = await mammoth.extractRawText({ buffer: bytes });
    const text = (value || '').trim();
    if (text.length > 0) {
      return { text, source: 'mammoth' };
    }
    return null;
  } catch (err) {
    console.error('[Parsing] DOCX parse failed:', err);
    return null;
  }
}

export async function extractTextFromPptx(bytes: Buffer): Promise<ParseResult | null> {
  try {
    const JSZip = (await import('jszip')).default;
    const { XMLParser } = await import('fast-xml-parser');
    const zip = await JSZip.loadAsync(bytes);
    const slides: string[] = [];
    const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' });
    const folder = zip.folder('ppt/slides');
    if (!folder) return null;
    const files = Object.keys(zip.files).filter((p) => p.startsWith('ppt/slides/slide') && p.endsWith('.xml'));
    files.sort();
    for (const path of files) {
      const file = zip.file(path);
      if (!file) continue;
      const xml = await file.async('text');
      const json = parser.parse(xml);
      // Extract all text nodes in a simple way: a:t nodes contain text runs
      const texts: string[] = [];
      function walk(node: unknown) {
        if (!node || typeof node !== 'object') return;
        for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
          if (k.endsWith(':t') || k === 'a:t') {
            if (typeof v === 'string') texts.push(v);
          } else if (typeof v === 'object') {
            walk(v as unknown);
          }
        }
      }
      walk(json);
      slides.push(texts.join(' '));
    }
    const text = slides.join('\n\n').trim();
    if (text.length > 0) {
      return { text, source: 'pptx', meta: { slideCount: slides.length } };
    }
    return null;
  } catch (err) {
    console.error('[Parsing] PPTX parse failed:', err);
    return null;
  }
}

export async function extractTextFromPlain(bytes: Buffer): Promise<ParseResult | null> {
  try {
    const text = bytes.toString('utf-8').trim();
    if (text.length > 0) return { text, source: 'plain' };
    return null;
  } catch (err) {
    console.error('[Parsing] Plain text decode failed:', err);
    return null;
  }
}

// Image preprocessing to improve OCR reliability: auto-rotate, grayscale, normalize,
// upscale small images and convert to high-quality JPEG for Vision/Tesseract.
async function preprocessImage(bytes: Buffer, mimeType: string) {
  try {
    const sharp = (await import('sharp')).default;
    let img = sharp(bytes, { failOnError: false });
    // auto-rotate using EXIF
    img = img.rotate();
    // basic metadata to decide resizing
    const meta = await img.metadata();
    const width = meta.width || 0;
    const height = meta.height || 0;
    // upscale if image is small — target larger width for better OCR (approx 1500px)
    const targetMin = 1500;
    if (width > 0 && width < targetMin) {
      img = img.resize({ width: targetMin });
    } else if (height > 0 && height < targetMin) {
      img = img.resize({ height: targetMin });
    }
    // improve contrast / normalize and convert to grayscale which often helps OCR
    img = img.grayscale().normalize().sharpen();
    // output as jpeg for consistent mime handling
    const out = await img.jpeg({ quality: 88, chromaSubsampling: '4:4:4' }).toBuffer();
    return { bytes: out, mimeType: 'image/jpeg' };
  } catch (err) {
    console.error('[Parsing] preprocessImage failed:', err);
    return { bytes, mimeType };
  }
}

async function ocrImageTesseract(bytes: Buffer): Promise<string | null> {
  try {
    // dynamic import to keep optional dependency
    const tesseract = await import('tesseract.js');
    const { createWorker } = tesseract;
    const worker = createWorker({ logger: () => {} });
    await worker.load();
    await worker.loadLanguage('eng');
    await worker.initialize('eng');
    // recognize accepts Buffer
    const { data } = await worker.recognize(bytes);
    await worker.terminate();
    const text = String(data?.text || '').trim();
    return text.length > 0 ? text : null;
  } catch (err) {
    console.error('[Parsing] Tesseract OCR failed:', err);
    return null;
  }
}

async function callVisionImagesAnnotate(base64Content: string, feature: 'TEXT_DETECTION' | 'DOCUMENT_TEXT_DETECTION', mimeType: string): Promise<string | null> {
  const apiKey = process.env.GOOGLE_CLOUD_VISION_API_KEY;
  if (!apiKey) {
    console.error('[Parsing] Missing GOOGLE_CLOUD_VISION_API_KEY');
    return null;
  }
  const payload = {
    requests: [
      {
        image: { content: base64Content },
        features: [{ type: feature }],
        imageContext: mimeType === 'image/tiff'
          ? { }
          : { languageHints: ['en'] }
      }
    ]
  } as const;

  const url = 'https://vision.googleapis.com/v1/images:annotate';
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-goog-api-key': apiKey },
        body: JSON.stringify(payload)
      });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(`Vision images:annotate failed (${res.status}): ${text}`);
      }
      const data: unknown = await res.json();
      const responses = (data as { responses?: Array<Record<string, unknown>> })?.responses || [];
      const first = responses[0] as { fullTextAnnotation?: { text?: string }, textAnnotations?: Array<{ description?: string }> } | undefined;
      const annotations = first?.fullTextAnnotation?.text
        || first?.textAnnotations?.[0]?.description
        || '';
      return (annotations || '').trim() || null;
    } catch (err) {
      console.error(`[Parsing] Vision images annotate attempt ${attempt} failed`, err);
      if (attempt === 3) return null;
      await new Promise(r => setTimeout(r, 500 * attempt));
    }
  }
  return null;
}

async function callVisionFilesAnnotate(base64Content: string): Promise<string | null> {
  const apiKey = process.env.GOOGLE_CLOUD_VISION_API_KEY;
  if (!apiKey) {
    console.error('[Parsing] Missing GOOGLE_CLOUD_VISION_API_KEY');
    return null;
  }
  // files:annotate supports PDF/TIFF inline up to ~10MB
  const payload = {
    requests: [
      {
        inputConfig: {
          content: base64Content,
          mimeType: 'application/pdf'
        },
        features: [{ type: 'DOCUMENT_TEXT_DETECTION' }]
      }
    ]
  } as const;
  const url = 'https://vision.googleapis.com/v1/files:annotate';
  // Defensive logging: base64 length and approximate MB
  try {
    const approxKb = Math.round((base64Content.length / 1024) * 100) / 100;
    console.debug(`[Parsing] callVisionFilesAnnotate: base64 size ~${approxKb}KB`);
  } catch {}

  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-goog-api-key': apiKey },
        body: JSON.stringify(payload)
      });
      if (!res.ok) {
        const text = await res.text();
        // If Vision returns a No input file error, try falling back to OAuth-based call
        if (res.status === 400 && /No input file/i.test(text)) {
          console.warn('[Parsing] files:annotate returned No input file; will retry using service account token if available');
          // attempt OAuth retry
          try {
            const { GoogleAuth } = await import('google-auth-library');
            const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/cloud-platform'] });
            const client = await auth.getClient();
            const tokenResp = await client.getAccessToken();
            const accessToken = typeof tokenResp === 'string' ? tokenResp : tokenResp?.token;
            if (accessToken) {
              const authRes = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
                body: JSON.stringify(payload)
              });
              if (!authRes.ok) {
                const t2 = await authRes.text();
                throw new Error(`Vision files:annotate (auth) failed (${authRes.status}): ${t2}`);
              }
              const dataAuth: unknown = await authRes.json();
              const topAuth = (dataAuth as { responses?: Array<{ responses?: Array<{ fullTextAnnotation?: { text?: string } }> }> })?.responses || [];
              const innerAuth = (topAuth[0]?.responses || []) as Array<{ fullTextAnnotation?: { text?: string } }>;
              const allTextAuth = innerAuth
                .map((r) => r?.fullTextAnnotation?.text || '')
                .filter(Boolean)
                .join('\n');
              return (allTextAuth || '').trim() || null;
            }
          } catch (authErr) {
            console.error('[Parsing] OAuth retry for files:annotate failed', authErr);
          }
        }
        throw new Error(`Vision files:annotate failed (${res.status}): ${text}`);
      }
      const data: unknown = await res.json();
      // files:annotate returns responses[].responses[].fullTextAnnotation
      const top = (data as { responses?: Array<{ responses?: Array<{ fullTextAnnotation?: { text?: string } }> }> })?.responses || [];
      const inner = (top[0]?.responses || []) as Array<{ fullTextAnnotation?: { text?: string } }>;
      const allText = inner
        .map((r) => r?.fullTextAnnotation?.text || '')
        .filter(Boolean)
        .join('\n');
      return (allText || '').trim() || null;
    } catch (err) {
      console.error(`[Parsing] Vision files annotate attempt ${attempt} failed`, err);
      if (attempt === 3) return null;
      await new Promise(r => setTimeout(r, 750 * attempt));
    }
  }
  return null;
}

export async function ocrImage(bytes: Buffer, mimeType: string): Promise<ParseResult | null> {
  // Preprocess first (configurable)
  const preprocessingEnabled = process.env.OCR_PREPROCESSING_ENABLED !== 'false';
  let inputBytes = bytes;
  let inputMime = mimeType;
  if (preprocessingEnabled) {
    try {
      const pre = await preprocessImage(bytes, mimeType);
      inputBytes = pre.bytes;
      inputMime = pre.mimeType;
    } catch (err) {
      console.error('[Parsing] preprocessImage failed (continuing):', err);
    }
  }

  // Try Vision first
  const base64 = inputBytes.toString('base64');
  const visionText = await callVisionImagesAnnotate(base64, 'DOCUMENT_TEXT_DETECTION', inputMime);
  if (visionText && visionText.length > 10) {
    return { text: visionText, source: 'vision-image' };
  }

  // If Vision returned empty or very short text, try Tesseract fallback
  try {
    const tesseractText = await ocrImageTesseract(inputBytes);
    if (tesseractText && tesseractText.length > 10) {
      return { text: tesseractText, source: 'tesseract-image' };
    }
  } catch (err) {
    console.error('[Parsing] tesseract fallback failed:', err);
  }

  // As a last attempt, if Vision returned something small, return it
  if (visionText && visionText.length > 0) return { text: visionText, source: 'vision-image' };

  return null;
}

export async function ocrPdfIfSmall(bytes: Buffer, docId?: string): Promise<ParseResult | null> {
  const idInfo = docId ? ` doc=${docId}` : '';
  // Only attempt inline OCR if file is small enough (<= 9MB for safety)
  try {
    console.debug(`[Parsing] ocrPdfIfSmall entry${idInfo} Buffer.isBuffer=${Buffer.isBuffer(bytes)} length=${bytes?.length}`);
  } catch {}
  if (!bytes || bytes.length === 0) {
    console.warn(`[Parsing] ocrPdfIfSmall called with empty bytes${idInfo}`);
    return null;
  }

  // Try inline files:annotate for small PDFs; fall back to async GCS on failure.
  if (bytes.length <= 9 * 1024 * 1024) {
    const base64 = bytes.toString('base64');
    if (!base64 || base64.length === 0) {
      console.warn('[Parsing] ocrPdfIfSmall: base64 encoding returned empty string');
    } else {
      const text = await callVisionFilesAnnotate(base64);
      if (text && text.length > 0) {
        return { text, source: 'vision-pdf' };
      }
    }
  } else {
    console.debug('[Parsing] PDF larger than inline threshold; using async GCS flow');
  }

  // As a more robust path, try async GCS-based OCR (requires GCS env setup)
  try {
    const asyncText = await ocrPdfAsyncUsingGcs(bytes, `doc-${docId || 'unknown'}`);
    if (asyncText && asyncText.length > 0) {
      return { text: asyncText, source: 'vision-pdf-async' };
    }
  } catch (err) {
    console.error('[Parsing] async GCS OCR attempt failed:', err);
  }

  return null;
}

// For large PDFs, use Vision asyncBatchAnnotateFiles via GCS. This requires a
// service account with permissions to write to the configured GCS bucket and to
// call the Vision API. Environment variables required:
// - GOOGLE_CLOUD_PROJECT (or GCP_PROJECT)
// - GCS_TEMP_BUCKET (bucket name to upload inputs and read outputs)
// - GOOGLE_APPLICATION_CREDENTIALS (path to service account JSON) OR
//   GOOGLE_SERVICE_ACCOUNT_KEY (JSON string)
// If these are not present the function will return null.
async function ocrPdfAsyncUsingGcs(bytes: Buffer, filenamePrefix = 'vision_async') : Promise<string | null> {
  const projectId = process.env.GOOGLE_CLOUD_PROJECT || process.env.GCP_PROJECT;
  const bucket = process.env.GCS_TEMP_BUCKET;
  if (!projectId || !bucket) {
    console.warn('[Parsing] async GCS OCR not configured (missing GOOGLE_CLOUD_PROJECT or GCS_TEMP_BUCKET)');
    return null;
  }

  try {
    // dynamic import so runtime only when needed
    const { Storage } = await import('@google-cloud/storage');
    const { GoogleAuth } = await import('google-auth-library');

    const storage = new Storage();
    const inputPath = `${filenamePrefix}/input-${Date.now()}.pdf`;
    const file = storage.bucket(bucket).file(inputPath);
    await file.save(bytes, { resumable: false, contentType: 'application/pdf' });

    const outputPrefix = `${filenamePrefix}/output-${Date.now()}/`;
    // Build asyncBatchAnnotate request
    const requestBody = {
      requests: [
        {
          inputConfig: { gcsSource: { uri: `gs://${bucket}/${inputPath}` }, mimeType: 'application/pdf' },
          features: [{ type: 'DOCUMENT_TEXT_DETECTION' }],
          outputConfig: { gcsDestination: { uri: `gs://${bucket}/${outputPrefix}` } }
        }
      ]
    };

    // Obtain an access token using service account credentials present in env
    const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/cloud-platform'] });
    const client = await auth.getClient();
    const tokenResp = await client.getAccessToken();
    const accessToken = typeof tokenResp === 'string' ? tokenResp : tokenResp?.token;
    if (!accessToken) {
      console.warn('[Parsing] Failed to obtain access token for async OCR');
      return null;
    }

    const url = `https://vision.googleapis.com/v1/files:asyncBatchAnnotate`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(requestBody)
    });
    if (!res.ok) {
      const t = await res.text();
      throw new Error(`asyncBatchAnnotate failed: ${res.status} ${t}`);
    }
    const op = await res.json();
    const operationName = op.name;
    // Poll operation until done
    const opUrl = `https://vision.googleapis.com/v1/${operationName}`;
    for (let i = 0; i < 60; i++) {
      const poll = await fetch(opUrl, { headers: { Authorization: `Bearer ${accessToken}` } });
      if (!poll.ok) {
        const t = await poll.text();
        console.warn('[Parsing] async op poll non-ok', poll.status, t);
      }
      const pollJson = await poll.json();
      if (pollJson.done) break;
      await new Promise(r => setTimeout(r, 2000));
    }

    // List output files under the outputPrefix and read json results
    const [files] = await storage.bucket(bucket).getFiles({ prefix: outputPrefix });
    for (const f of files) {
      if (!f.name.endsWith('.json')) continue;
      const [contents] = await f.download();
      try {
        const parsed = JSON.parse(contents.toString('utf8'));
        const responses = parsed.responses || [];
        for (const r of responses) {
          const text = r.fullTextAnnotation?.text || '';
          if (text && text.trim().length > 0) return text.trim();
        }
      } catch (err) {
        console.warn('[Parsing] failed to parse vision output json', err);
      }
    }

    return null;
  } catch (err) {
    console.error('[Parsing] async GCS OCR failed:', err);
    return null;
  }
}

export interface MinimalDocumentForParsing {
  id: string;
  storage_path: string;
  file_type: string;
}

export async function parseDocumentToText(document: MinimalDocumentForParsing): Promise<ParseResult | null> {
  const { storage_path, file_type } = document;
  const downloaded = await downloadDocumentBytes(storage_path);
  if (!downloaded) return null;
  const { bytes, mimeType } = downloaded;
  // Defensive logging to help track down empty downloads that cause Vision errors
  try {
    console.debug('[Parsing] parseDocumentToText downloaded bytes length:', bytes?.length, 'mimeType:', mimeType, 'storage_path:', storage_path, 'file_type:', file_type);
  } catch {}
  if (!bytes || bytes.length === 0) {
    try {
      await adminClient
        .from('documents')
        .update({ metadata: { ...(document as any).metadata, ocr_diagnostics: { download_empty: true, checked_at: new Date().toISOString() } }, status: 'failed' })
        .eq('id', document.id);
    } catch (err) {
      console.error('[Parsing] Failed to write empty-download diagnostic:', err);
    }
    console.warn('[Parsing] parseDocumentToText: downloaded file is empty for', storage_path);
    return null;
  }
  const type = (file_type || mimeType || '').toLowerCase();

  if (type.includes('pdf')) {
    // Try native text extraction first
    // Use a copy to avoid any downstream mutation issues
    const pdfBytesCopy = Buffer.from(bytes);
    let result = await extractTextFromPDF(pdfBytesCopy);
    if (result && result.text.trim().length > 0) return result;
    // Fallback to Vision OCR for small PDFs
    result = await ocrPdfIfSmall(Buffer.from(bytes), document.id);
    if (result && result.text.trim().length > 0) return result;
    return null;
  }
  if (type.includes('word') || type.includes('officedocument.wordprocessingml.document') || storage_path.toLowerCase().endsWith('.docx')) {
    return await extractTextFromDocx(bytes);
  }
  if (type.includes('powerpoint') || type.includes('officedocument.presentationml.presentation') || storage_path.toLowerCase().endsWith('.pptx')) {
    return await extractTextFromPptx(bytes);
  }
  if (type.startsWith('text/')) {
    return await extractTextFromPlain(bytes);
  }
  if (type.startsWith('image/')) {
    return await ocrImage(bytes, type);
  }

  // Unknown type; attempt plain decode as last resort
  return await extractTextFromPlain(bytes);
}


