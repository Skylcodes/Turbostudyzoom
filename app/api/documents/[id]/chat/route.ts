import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/utils/supabase-admin';

const admin = getSupabaseAdmin();

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
	try {
		const { message } = await request.json();
		if (!message || typeof message !== 'string') {
			return NextResponse.json({ error: 'message required' }, { status: 400 });
		}
		const p = await params;
		const documentId = p.id;
		const { data: doc, error: docErr } = await admin
			.from('documents')
			.select('id, parsed_text, original_filename')
			.eq('id', documentId)
			.single();
		if (docErr || !doc) return NextResponse.json({ error: 'Document not found' }, { status: 404 });
		const context = String(doc.parsed_text || '');

		const apiKey = process.env.OPENAI_API_KEY;
		if (!apiKey) throw new Error('Missing OPENAI_API_KEY');
		const sys = 'You are a helpful academic assistant. Prefer answers grounded in the provided document context when relevant, but you may answer general questions too. Keep responses concise and accurate.';
		const userPrompt = `Document: ${doc.original_filename}\n\nContext (may be truncated):\n${context.slice(0, 12000)}\n\nUser question: ${message}`;
		for (let attempt = 1; attempt <= 3; attempt++) {
			try {
				const res = await fetch('https://api.openai.com/v1/chat/completions', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
					body: JSON.stringify({
						model: 'gpt-4o-mini',
						messages: [
							{ role: 'system', content: sys },
							{ role: 'user', content: userPrompt }
						],
						temperature: 0.2
					})
				});
				if (!res.ok) {
					const text = await res.text();
					throw new Error(`OpenAI error ${res.status}: ${text}`);
				}
				const data = await res.json();
				const content = data?.choices?.[0]?.message?.content || '';
				return NextResponse.json({ success: true, content });
			} catch (err) {
				if (attempt === 3) throw err;
				await new Promise(r => setTimeout(r, 400 * attempt));
			}
		}
		return NextResponse.json({ error: 'Chat failed' }, { status: 500 });
	} catch (error) {
		console.error('Chat API error:', error);
		return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
	}
}


