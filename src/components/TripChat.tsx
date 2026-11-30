import { useEffect, useRef, useState } from 'react';
import { BellRing, Send } from 'lucide-react';
import type { ChatMessage } from '../types';
import { formatRelativeTime } from '../utils/geo';

interface TripChatProps {
  messages: ChatMessage[];
  currentUserId: string;
  onSendMessage: (text: string) => void;
}

const QUICK_MESSAGES = [
  'Almost there!',
  'Where are you standing?',
  'Meet near the main gate',
];

export function TripChat({ messages, currentUserId, onSendMessage }: TripChatProps) {
  const [draft, setDraft] = useState('');
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed) return;
    onSendMessage(trimmed);
    setDraft('');
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl flex flex-col h-[460px]">
      <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
        <h3 className="text-sm font-semibold text-slate-900">
          Trip Messages & Alerts
        </h3>
        <span className="text-xs text-slate-500 font-mono tabular-nums">
          {messages.length}
        </span>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {messages.length === 0 ? (
          <div className="text-center py-10 text-xs text-slate-500">
            No messages yet. Coordinate meeting spots with your trip group here.
          </div>
        ) : (
          messages.map((m) => {
            if (m.type === 'arrival') {
              return (
                <div
                  key={m.id}
                  className="bg-emerald-50 border border-emerald-200 rounded-xl px-3.5 py-2.5 text-xs text-emerald-900 flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2 font-medium">
                    <BellRing className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>{m.text}</span>
                  </div>
                  <span className="text-[11px] text-emerald-700 font-mono tabular-nums shrink-0">
                    {formatRelativeTime(m.createdAt)}
                  </span>
                </div>
              );
            }

            if (m.type === 'system') {
              return (
                <div
                  key={m.id}
                  className="text-center text-[11px] text-slate-500 py-1"
                >
                  {m.text} · {formatRelativeTime(m.createdAt)}
                </div>
              );
            }

            const isMe = m.senderId === currentUserId;
            return (
              <div
                key={m.id}
                className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}
              >
                <div className="text-[11px] text-slate-500 mb-1 flex items-center gap-1.5">
                  <span className="font-medium text-slate-700">
                    {isMe ? 'You' : m.senderName}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {formatRelativeTime(m.createdAt)}
                  </span>
                </div>
                <div
                  className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-sm ${
                    isMe
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-100 text-slate-900'
                  }`}
                >
                  {m.text}
                </div>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      <div className="p-3 border-t border-slate-100 space-y-2.5">
        <div className="flex flex-wrap gap-1.5">
          {QUICK_MESSAGES.map((qm) => (
            <button
              key={qm}
              type="button"
              onClick={() => onSendMessage(qm)}
              className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-[11px] font-medium text-slate-700 transition-colors"
            >
              {qm}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="flex items-center gap-2">
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Message trip members..."
            maxLength={400}
            className="flex-1 h-10 px-3.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
          />
          <button
            type="submit"
            disabled={!draft.trim()}
            className="h-10 px-4 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-40 transition-colors inline-flex items-center gap-1.5 shrink-0"
          >
            <Send className="w-3.5 h-3.5" />
            Send
          </button>
        </form>
      </div>
    </div>
  );
}
