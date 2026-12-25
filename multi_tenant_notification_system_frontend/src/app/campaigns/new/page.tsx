'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { AppShell } from '@/components/app-shell';
import { useAuth } from '@/components/auth-context';
import { Spinner } from '@/components/loading-skeleton';
import { api, ApiError } from '@/lib/api';
import { Contact } from '@/lib/types';

const TEMPLATE_REGEX = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;
const HELPER_VARS = ['name', 'email', 'date'];

function extractTemplateVars(template: string): string[] {
  const vars = new Set<string>();
  const regex = new RegExp(TEMPLATE_REGEX.source, 'g');
  let match = regex.exec(template);
  while (match !== null) {
    if (match[1]) vars.add(match[1]);
    match = regex.exec(template);
  }
  return Array.from(vars);
}

function getContactVarValue(contact: Contact, key: string): string | undefined {
  if (key === 'name') return contact.name;
  if (key === 'email') return contact.email;
  return contact.attributes?.[key];
}

export default function NewCampaignPage() {
  const { user } = useAuth();
  const router = useRouter();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const [contacts, setContacts] = useState<Contact[]>([]);
  const [loadingContacts, setLoadingContacts] = useState(true);
  const [name, setName] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [customTagsInput, setCustomTagsInput] = useState('');
  const [messageTemplate, setMessageTemplate] = useState(
    'Hello {{name}}, your appointment is scheduled for {{date}}.',
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    let active = true;
    const load = async () => {
      try {
        const list = await api.listContacts();
        if (active) setContacts(list);
      } catch {
        // Non-fatal for form creation
      } finally {
        if (active) setLoadingContacts(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [user]);

  const availableTags = useMemo(() => {
    const tagSet = new Set<string>();
    for (const c of contacts) {
      for (const t of c.tags) {
        if (t.trim()) tagSet.add(t.trim());
      }
    }
    return Array.from(tagSet).sort();
  }, [contacts]);

  const effectiveTags = useMemo(() => {
    const extra = customTagsInput
      .split(',')
      .map((t) => t.trim())
      .filter((t) => t.length > 0);
    return Array.from(new Set([...selectedTags, ...extra]));
  }, [selectedTags, customTagsInput]);

  const templateVars = useMemo(
    () => extractTemplateVars(messageTemplate),
    [messageTemplate],
  );

  const previewStats = useMemo(() => {
    const matched =
      effectiveTags.length === 0
        ? contacts
        : contacts.filter((c) =>
            c.tags.some((t) => effectiveTags.includes(t)),
          );

    let optedOut = 0;
    let missingVars = 0;
    let eligible = 0;
    let sampleRendered: string | null = null;

    for (const contact of matched) {
      if (contact.optedOut) {
        optedOut += 1;
        continue;
      }

      const missing = templateVars.filter((key) => {
        const val = getContactVarValue(contact, key);
        return typeof val !== 'string' || val.trim().length === 0;
      });

      if (missing.length > 0) {
        missingVars += 1;
        continue;
      }

      eligible += 1;
      if (sampleRendered === null) {
        sampleRendered = messageTemplate.replace(
          new RegExp(TEMPLATE_REGEX.source, 'g'),
          (_m, key: string) => getContactVarValue(contact, key) ?? '',
        );
      }
    }

    return {
      totalMatched: matched.length,
      eligible,
      optedOut,
      missingVars,
      sampleRendered,
    };
  }, [contacts, effectiveTags, templateVars, messageTemplate]);

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag],
    );
  };

  const insertVariable = (variable: string) => {
    const token = `{{${variable}}}`;
    const el = textareaRef.current;
    if (!el) {
      setMessageTemplate((prev) => `${prev}${token}`);
      return;
    }

    const start = el.selectionStart ?? messageTemplate.length;
    const end = el.selectionEnd ?? messageTemplate.length;
    const next =
      messageTemplate.slice(0, start) + token + messageTemplate.slice(end);
    setMessageTemplate(next);

    requestAnimationFrame(() => {
      el.focus();
      const cursor = start + token.length;
      el.setSelectionRange(cursor, cursor);
    });
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const created = await api.createCampaign({
        name: name.trim(),
        messageTemplate,
        ...(effectiveTags.length > 0 ? { targetTags: effectiveTags } : {}),
      });
      router.push(`/campaigns/${created._id}`);
    } catch (err: unknown) {
      if (err instanceof ApiError && err.status === 409) {
        setError(
          err.message ||
            'A campaign with this name already exists in your organisation.',
        );
      } else {
        setError(
          err instanceof ApiError ? err.message : 'Failed to create campaign.',
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AppShell>
      <div className="mb-8 flex items-center justify-between">
        <div>
          <Link
            href="/dashboard"
            className="text-sm font-medium text-indigo-600 hover:text-indigo-700"
          >
            ← Back to Dashboard
          </Link>
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-900">
            Create Campaign
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            New campaigns are saved as <strong>Draft</strong>. Only{' '}
            <strong>ADMIN</strong> users can launch them.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <form
          onSubmit={handleSubmit}
          className="space-y-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-2"
        >
          {error && (
            <div
              role="alert"
              className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
            >
              {error}
            </div>
          )}

          <div>
            <label
              htmlFor="campaign-name"
              className="block text-sm font-medium text-slate-700"
            >
              Campaign Name *
            </label>
            <input
              id="campaign-name"
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="January Appointment Reminders"
              className="mt-1.5 block w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
            <p className="mt-1 text-xs text-slate-500">
              Must be unique within your organisation.
            </p>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700">
              Target Tags
            </label>
            <p className="mt-0.5 text-xs text-slate-500">
              Select tags to target. Leave empty to target all contacts in your
              organisation.
            </p>

            {availableTags.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-2">
                {availableTags.map((tag) => {
                  const active = selectedTags.includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => toggleTag(tag)}
                      className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                        active
                          ? 'border-indigo-600 bg-indigo-600 text-white'
                          : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-indigo-300'
                      }`}
                    >
                      {active ? '✓ ' : '+ '}
                      {tag}
                    </button>
                  );
                })}
              </div>
            )}

            <input
              type="text"
              value={customTagsInput}
              onChange={(e) => setCustomTagsInput(e.target.value)}
              placeholder="Or enter comma-separated tags (e.g. vip, appointment)"
              className="mt-3 block w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="message-template"
                className="block text-sm font-medium text-slate-700"
              >
                Message Template *
              </label>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-slate-500">Insert:</span>
                {HELPER_VARS.map((variable) => (
                  <button
                    key={variable}
                    type="button"
                    onClick={() => insertVariable(variable)}
                    className="rounded bg-indigo-50 px-2 py-0.5 text-xs font-mono font-medium text-indigo-700 transition hover:bg-indigo-100"
                  >
                    {`{{${variable}}}`}
                  </button>
                ))}
              </div>
            </div>

            <textarea
              ref={textareaRef}
              id="message-template"
              required
              rows={5}
              value={messageTemplate}
              onChange={(e) => setMessageTemplate(e.target.value)}
              placeholder="Hello {{name}}, your appointment is scheduled for {{date}}."
              className="mt-2 block w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <Link
              href="/dashboard"
              className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </Link>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-60"
            >
              {submitting && <Spinner className="h-4 w-4 text-white" />}
              {submitting ? 'Creating...' : 'Create Draft Campaign'}
            </button>
          </div>
        </form>

        {/* Live Audience & Template Preview */}
        <aside className="space-y-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-sm font-semibold text-slate-900">
              Audience Preview
            </h2>
            {loadingContacts ? (
              <div className="mt-4 flex items-center gap-2 text-sm text-slate-500">
                <Spinner className="h-4 w-4 text-indigo-600" />
                Calculating matching contacts...
              </div>
            ) : (
              <div className="mt-4 space-y-3 text-sm">
                <div className="flex items-center justify-between">
                  <span className="text-slate-600">Matched contacts</span>
                  <span className="font-bold text-slate-900">
                    {previewStats.totalMatched}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-emerald-700">Eligible to send</span>
                  <span className="font-bold text-emerald-700">
                    {previewStats.eligible}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Opted out (skipped)</span>
                  <span className="font-semibold text-slate-700">
                    {previewStats.optedOut}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-amber-700">
                    Missing vars (skipped)
                  </span>
                  <span className="font-semibold text-amber-700">
                    {previewStats.missingVars}
                  </span>
                </div>

                {(previewStats.optedOut > 0 || previewStats.missingVars > 0) && (
                  <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                    <strong>Heads up:</strong> Contacts who opted out or are
                    missing{' '}
                    {templateVars.length > 0
                      ? templateVars.map((v) => `{{${v}}}`).join(', ')
                      : 'template variables'}{' '}
                    will be automatically skipped with a recorded reason.
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-sm font-semibold text-slate-900">
              Rendered Sample
            </h2>
            <div className="mt-3 rounded-lg border border-slate-100 bg-slate-50 p-3 text-sm text-slate-700">
              {previewStats.sampleRendered ??
                'No eligible contact matches the current tags/template yet.'}
            </div>
          </div>
        </aside>
      </div>
    </AppShell>
  );
}
