"use client";
import React, { useEffect, useMemo, useState } from 'react';
import { Document } from '@/types/Document';
import { supabase } from '@/utils/supabase';
import { Button } from '@/components/ui/Button';

async function fetchDoc(id: string): Promise<Document | null> {
	const { data, error } = await supabase.from('documents').select('*').eq('id', id).single();
	if (error) return null;
	return data as Document;
}

export default function DocumentDetailPage({ params }: { params: Promise<{ id: string }> }) {
	const [doc, setDoc] = useState<Document | null>(null);
	const [loading, setLoading] = useState(true);
	const [summaryLoading, setSummaryLoading] = useState(false);
	const [chatLoading, setChatLoading] = useState(false);
	const [chatInput, setChatInput] = useState('');
	const [chatMessages, setChatMessages] = useState<Array<{ role: 'user' | 'assistant'; content: string }>>([]);

    useEffect(() => {
        let mounted = true;
        (async () => {
            const p = await params;
            const d = await fetchDoc(p.id);
            if (mounted) {
                setDoc(d);
                setLoading(false);
            }
        })();
        return () => {
            mounted = false;
        };
    }, [params]);

	const hasCached = useMemo(() => !!(doc?.title && doc.summary && doc.key_points), [doc]);

	const generateSummary = async () => {
		if (!doc) return;
		setSummaryLoading(true);
		try {
			const res = await fetch(`/api/documents/${doc.id}/summarize`, { method: 'POST' });
			const data = await res.json();
			if (data?.success) {
				const refreshed = await fetchDoc(doc.id);
				setDoc(refreshed);
			}
		} finally {
			setSummaryLoading(false);
		}
	};

	const sendChat = async () => {
		if (!doc || !chatInput.trim()) return;
		const userMsg = { role: 'user' as const, content: chatInput.trim() };
		setChatMessages(prev => [...prev, userMsg]);
		setChatInput('');
		setChatLoading(true);
		try {
			const res = await fetch(`/api/documents/${doc.id}/chat`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ message: userMsg.content })
			});
			const data = await res.json();
			if (data?.success) {
				setChatMessages(prev => [...prev, { role: 'assistant', content: data.content }]);
			}
		} finally {
			setChatLoading(false);
		}
	};

	if (loading) return <div className="p-6">Loading...</div>;
	if (!doc) return <div className="p-6">Document not found</div>;

	return (
		<div className="p-4 md:p-6 grid grid-cols-1 md:grid-cols-3 gap-6">
			<div className="md:col-span-2 space-y-4">
				<div className="flex items-center justify-between">
					<h1 className="text-2xl font-semibold">{doc.title || doc.original_filename}</h1>
					<Button onClick={generateSummary} disabled={summaryLoading}>
						{summaryLoading ? 'Generating…' : hasCached ? 'Regenerate Summary' : 'Generate Summary'}
					</Button>
				</div>
				<div className="space-y-2">
					<h2 className="text-lg font-medium">Summary</h2>
					<p className="text-sm leading-6 whitespace-pre-wrap">{doc.summary || 'No summary yet.'}</p>
				</div>
				<div className="space-y-2">
					<h2 className="text-lg font-medium">Key Points</h2>
					<ul className="list-disc pl-6 space-y-1">
						{Array.isArray(doc.key_points) ? (doc.key_points as string[]).map((kp, idx) => (
							<li key={idx}>{kp}</li>
						)) : <li>No key points yet.</li>}
					</ul>
				</div>
			</div>
			<div className="md:col-span-1 bg-neutral-900 text-neutral-100 rounded-lg p-4 flex flex-col" style={{minHeight: '60vh'}}>
				<h2 className="text-lg font-semibold mb-2">Chat about this document</h2>
				<div className="flex-1 overflow-auto space-y-3 pr-1">
					{chatMessages.length === 0 && (
						<div className="text-sm text-neutral-400">Ask anything about this document or general questions.</div>
					)}
					{chatMessages.map((m, idx) => (
						<div key={idx} className={m.role === 'user' ? 'text-right' : 'text-left'}>
							<div className={`inline-block px-3 py-2 rounded-lg max-w-[90%] ${m.role === 'user' ? 'bg-blue-600 text-white' : 'bg-neutral-800'}`}>
								{m.content}
							</div>
						</div>
					))}
				</div>
				<div className="mt-3 flex gap-2">
					<input className="flex-1 bg-neutral-800 rounded px-3 py-2 text-sm outline-none" placeholder="Type your message…" value={chatInput} onChange={e => setChatInput(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') sendChat(); }} />
					<Button onClick={sendChat} disabled={chatLoading || !chatInput.trim()}>{chatLoading ? 'Sending…' : 'Send'}</Button>
				</div>
			</div>
		</div>
	);
}


