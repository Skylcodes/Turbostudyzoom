import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/utils/supabase-admin';

const admin = getSupabaseAdmin();

function chunkText(input: string, maxChars = 12000): string[] {
	const chunks: string[] = [];
	let i = 0;
	while (i < input.length) {
		chunks.push(input.slice(i, i + maxChars));
		i += maxChars;
	}
	return chunks;
}

async function callOpenAI(prompt: string): Promise<{ title: string; summary: string; key_points: string[] } | null> {
	const apiKey = process.env.OPENAI_API_KEY;
	if (!apiKey) throw new Error('Missing OPENAI_API_KEY');
	const body = {
		model: 'gpt-4o-mini',
		messages: [
			{ role: 'system', content: 'You are a precise academic summarizer. Return clean JSON only.' },
			{ role: 'user', content: prompt }
		],
		response_format: { type: 'json_object' },
		temperature: 0.2
	};
	for (let attempt = 1; attempt <= 3; attempt++) {
		try {
			const res = await fetch('https://api.openai.com/v1/chat/completions', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
				body: JSON.stringify(body)
			});
			if (!res.ok) {
				const text = await res.text();
				throw new Error(`OpenAI error ${res.status}: ${text}`);
			}
			const data = await res.json();
			const content = data?.choices?.[0]?.message?.content || '{}';
			const parsed = JSON.parse(content);
			return {
				title: String(parsed.title || ''),
				summary: String(parsed.summary || ''),
				key_points: Array.isArray(parsed.key_points) ? parsed.key_points.map((x: unknown) => String(x)) : []
			};
		} catch (err) {
			if (attempt === 3) throw err;
			await new Promise(r => setTimeout(r, 400 * attempt));
		}
	}
	return null;
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
	try {
		const p = await params;
		const documentId = p.id;
		const { data: doc, error: docErr } = await admin
			.from('documents')
			.select('id, user_id, parsed_text, title, summary, key_points, original_filename')
			.eq('id', documentId)
			.single();
		if (docErr || !doc) {
			return NextResponse.json({ error: 'Document not found' }, { status: 404 });
		}
		if (!doc.parsed_text || String(doc.parsed_text).trim().length === 0) {
			return NextResponse.json({ error: 'Document has no parsed_text yet' }, { status: 400 });
		}
		// Return cached if available
		if (doc.title && doc.summary && doc.key_points) {
			return NextResponse.json({ success: true, title: doc.title, summary: doc.summary, key_points: doc.key_points });
		}

		// Build prompt from chunks to fit within model limits
		const chunks = chunkText(String(doc.parsed_text));
		const prompt = `You will receive a document's text in one or more parts. Produce concise JSON with fields: {"title": string, "summary": string (2-3 paragraphs), "key_points": string[5..10]}. Ensure JSON is valid. Document name: ${doc.original_filename}. Document text parts (concatenate logically):\n\n${chunks.map((c, i) => `--- Part ${i + 1} ---\n${c}`).join('\n\n')}`;
		const result = await callOpenAI(prompt);
		if (!result) {
			return NextResponse.json({ error: 'Summary generation failed' }, { status: 500 });
		}

		await admin
			.from('documents')
			.update({ title: result.title, summary: result.summary, key_points: result.key_points })
			.eq('id', documentId);

		return NextResponse.json({ success: true, ...result });
	} catch (error) {
		console.error('Summarize API error:', error);
		return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
	}
}


