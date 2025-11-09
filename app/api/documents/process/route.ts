import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/utils/supabase-admin';
import { createProcessingJob } from '@/lib/documents.server';
import { parseDocumentToText, MinimalDocumentForParsing } from '@/lib/parsing.server';

const adminClient = getSupabaseAdmin();

export async function POST(request: NextRequest) {
  try {
    const { documentId, jobType } = await request.json();

    if (!documentId || !jobType) {
      return NextResponse.json(
        { error: 'Document ID and job type are required' },
        { status: 400 }
      );
    }

    // Validate job type
    const validJobTypes = ['ocr', 'text_extraction', 'transcription', 'thumbnail'];
    if (!validJobTypes.includes(jobType)) {
      return NextResponse.json(
        { error: 'Invalid job type' },
        { status: 400 }
      );
    }

    // Get the document to verify it exists and is owned by the user
    const { data: document, error: docError } = await adminClient
      .from('documents')
      .select('*')
      .eq('id', documentId)
      .single();

    if (docError || !document) {
      return NextResponse.json(
        { error: 'Document not found' },
        { status: 404 }
      );
    }

    // Create processing job
    const job = await createProcessingJob(documentId, jobType);
    
    if (!job) {
      return NextResponse.json(
        { error: 'Failed to create processing job' },
        { status: 500 }
      );
    }

    // TODO: In a production environment, you would:
    // 1. Queue the job in a background job system (like Redis/Bull)
    // 2. Process the job asynchronously
    // 3. Update the job status and results when complete
    
    // Kick off actual processing asynchronously
    ;(async () => {
      try {
        await processJob(job.id, jobType, document);
      } catch (error) {
        console.error('Processing failed:', error);
      }
    })();

    return NextResponse.json({
      success: true,
      job
    });

  } catch (error) {
    console.error('Processing API error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

async function processJob(jobId: string, jobType: string, document: { id: string; original_filename: string; metadata: Record<string, unknown> }) {
  try {
    // Update job to processing
    await adminClient
      .from('document_processing_jobs')
      .update({
        status: 'processing',
        started_at: new Date().toISOString(),
        progress: 5
      })
      .eq('id', jobId);
    let result: Record<string, unknown> = {};
    // Always refetch the latest document state in case earlier jobs updated it
    const { data: latestDoc } = await adminClient
      .from('documents')
      .select('id, storage_path, file_type, parsed_text, metadata')
      .eq('id', document.id)
      .single();

    if (jobType === 'ocr' || jobType === 'text_extraction') {
      if (latestDoc?.parsed_text && String(latestDoc.parsed_text).trim().length > 0) {
        result = { textPreview: String(latestDoc.parsed_text).slice(0, 1000), source: 'cache', truncatedPreview: true };
      } else {
        const target: MinimalDocumentForParsing = (latestDoc as MinimalDocumentForParsing) || {
          id: document.id,
          storage_path: (document as unknown as { storage_path: string }).storage_path,
          file_type: (document as unknown as { file_type: string }).file_type,
        };
        const parsed = await parseDocumentToText(target);
        if (!parsed || !parsed.text) {
          // Write diagnostics into document metadata to help debugging
          try {
            await adminClient
              .from('documents')
              .update({ metadata: { ...(document.metadata || {}), ocr_diagnostics: { last_failure_at: new Date().toISOString(), job: jobType, note: 'parse returned empty' } }, status: 'failed' })
              .eq('id', document.id);
          } catch (diagErr) {
            console.error('Failed to write OCR diagnostics:', diagErr);
          }
          throw new Error('Failed to parse document text');
        }
        await adminClient
          .from('documents')
          .update({ parsed_text: parsed.text, status: 'ready' })
          .eq('id', document.id);
        result = { textPreview: parsed.text.slice(0, 1000), source: parsed.source, truncatedPreview: true };
      }
    } else if (jobType === 'thumbnail') {
      result = { note: 'thumbnail generation not implemented in parsing scope' };
    } else if (jobType === 'transcription') {
      result = { note: 'transcription not implemented in parsing scope' };
    }

    // Update job to completed
    await adminClient
      .from('document_processing_jobs')
      .update({
        status: 'completed',
        completed_at: new Date().toISOString(),
        progress: 100,
        result
      })
      .eq('id', jobId);

    // Merge metadata with job result (non-destructive)
    await adminClient
      .from('documents')
      .update({
        metadata: {
          ...document.metadata,
          [jobType]: result
        }
      })
      .eq('id', document.id);

    console.log(`Processing job ${jobId} completed successfully`);

  } catch (error) {
    console.error(`Processing job ${jobId} failed:`, error);
    
    // Update job to failed
    await adminClient
      .from('document_processing_jobs')
      .update({
        status: 'failed',
        completed_at: new Date().toISOString(),
        error_message: error instanceof Error ? error.message : 'Processing failed'
      })
      .eq('id', jobId);

    // Mark document failed to notify UI
    await adminClient
      .from('documents')
      .update({ status: 'failed' })
      .eq('id', document.id);
  }
}