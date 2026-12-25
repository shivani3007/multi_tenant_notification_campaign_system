'use client';

import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { AppShell } from '@/components/app-shell';
import { useAuth } from '@/components/auth-context';
import { Spinner, TableSkeleton } from '@/components/loading-skeleton';
import { api, ApiError } from '@/lib/api';
import { Contact } from '@/lib/types';

export default function ContactsPage() {
  const { user } = useAuth();
  const [allContacts, setAllContacts] = useState<Contact[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [activeTag, setActiveTag] = useState('');
  const [tagInput, setTagInput] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [togglingIds, setTogglingIds] = useState<Set<string>>(new Set());

  // Add Contact modal state
  const [showModal, setShowModal] = useState(false);
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newTags, setNewTags] = useState('');
  const [newDate, setNewDate] = useState('');
  const [newExtraKey, setNewExtraKey] = useState('');
  const [newExtraValue, setNewExtraValue] = useState('');
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const fetchContacts = useCallback(async (tagFilter?: string) => {
    setLoading(true);
    setError(null);
    try {
      const [filtered, full] = await Promise.all([
        api.listContacts(tagFilter),
        tagFilter ? api.listContacts() : Promise.resolve(null),
      ]);
      setContacts(filtered);
      setAllContacts(full ?? filtered);
    } catch (err: unknown) {
      setError(
        err instanceof ApiError ? err.message : 'Failed to load contacts.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user) {
      void fetchContacts(activeTag);
    }
  }, [user, activeTag, fetchContacts]);

  const availableTags = useMemo(() => {
    const tagSet = new Set<string>();
    for (const c of allContacts) {
      for (const t of c.tags) {
        if (t.trim()) tagSet.add(t.trim());
      }
    }
    return Array.from(tagSet).sort();
  }, [allContacts]);

  const handleApplyTagFilter = (e: FormEvent) => {
    e.preventDefault();
    setActiveTag(tagInput.trim());
  };

  const handleSelectChip = (tag: string) => {
    const next = activeTag === tag ? '' : tag;
    setTagInput(next);
    setActiveTag(next);
  };

  const handleToggleOptOut = async (contact: Contact) => {
    const nextOptedOut = !contact.optedOut;
    setError(null);

    // Optimistic update
    setContacts((prev) =>
      prev.map((c) =>
        c._id === contact._id ? { ...c, optedOut: nextOptedOut } : c,
      ),
    );
    setTogglingIds((prev) => new Set(prev).add(contact._id));

    try {
      const updated = await api.updateContactOptOut(contact._id, nextOptedOut);
      setContacts((prev) =>
        prev.map((c) => (c._id === contact._id ? updated : c)),
      );
      setAllContacts((prev) =>
        prev.map((c) => (c._id === contact._id ? updated : c)),
      );
    } catch (err: unknown) {
      // Roll back optimistic change
      setContacts((prev) =>
        prev.map((c) =>
          c._id === contact._id ? { ...c, optedOut: contact.optedOut } : c,
        ),
      );
      setError(
        err instanceof ApiError
          ? err.message
          : 'Failed to update opt-out status.',
      );
    } finally {
      setTogglingIds((prev) => {
        const next = new Set(prev);
        next.delete(contact._id);
        return next;
      });
    }
  };

  const resetModal = () => {
    setNewName('');
    setNewEmail('');
    setNewTags('');
    setNewDate('');
    setNewExtraKey('');
    setNewExtraValue('');
    setFormError(null);
  };

  const handleCreateContact = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setCreating(true);

    const tags = newTags
      .split(',')
      .map((t) => t.trim())
      .filter((t) => t.length > 0);

    const attributes: Record<string, string> = {};
    if (newDate.trim()) {
      attributes.date = newDate.trim();
    }
    if (newExtraKey.trim() && newExtraValue.trim()) {
      attributes[newExtraKey.trim()] = newExtraValue.trim();
    }

    try {
      await api.createContact({
        name: newName.trim(),
        email: newEmail.trim(),
        tags,
        attributes,
      });
      setShowModal(false);
      resetModal();
      await fetchContacts(activeTag);
    } catch (err: unknown) {
      if (err instanceof ApiError && err.status === 409) {
        setFormError(
          err.message ||
            'A contact with this email already exists in your organisation.',
        );
      } else {
        setFormError(
          err instanceof ApiError ? err.message : 'Failed to create contact.',
        );
      }
    } finally {
      setCreating(false);
    }
  };

  return (
    <AppShell>
      <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Contacts
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Manage subscribers, tags, template attributes, and opt-out
            preferences.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            resetModal();
            setShowModal(true);
          }}
          className="inline-flex items-center rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700"
        >
          + Add Contact
        </button>
      </div>

      {/* Filter Bar */}
      <div className="mb-6 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <form
          onSubmit={handleApplyTagFilter}
          className="flex flex-col gap-3 sm:flex-row sm:items-center"
        >
          <input
            type="text"
            value={tagInput}
            onChange={(e) => setTagInput(e.target.value)}
            placeholder="Filter by tag (e.g. vip, appointment)"
            className="flex-1 rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
          />
          <div className="flex items-center gap-2">
            <button
              type="submit"
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-slate-800"
            >
              Filter
            </button>
            {activeTag && (
              <button
                type="button"
                onClick={() => {
                  setTagInput('');
                  setActiveTag('');
                }}
                className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-50"
              >
                Clear
              </button>
            )}
          </div>
        </form>

        {availableTags.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-slate-500">Tags:</span>
            {availableTags.map((tag) => {
              const isSelected = activeTag === tag;
              return (
                <button
                  key={tag}
                  type="button"
                  onClick={() => handleSelectChip(tag)}
                  className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${
                    isSelected
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {tag}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="mb-6 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
        >
          {error}
        </div>
      )}

      {/* Contacts Table */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <h2 className="text-base font-semibold text-slate-900">
            {activeTag ? `Contacts tagged "${activeTag}"` : 'All Contacts'}
          </h2>
          <span className="text-xs font-medium text-slate-500">
            {loading ? 'Loading...' : `${contacts.length} contact(s)`}
          </span>
        </div>

        {loading ? (
          <TableSkeleton rows={6} cols={5} />
        ) : contacts.length === 0 ? (
          <div className="px-6 py-16 text-center">
            <p className="text-base font-medium text-slate-900">
              No contacts found
            </p>
            <p className="mt-1 text-sm text-slate-500">
              {activeTag
                ? 'Try clearing your tag filter or adding a contact with this tag.'
                : 'Add your first contact to get started.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-6 py-3">Name</th>
                  <th className="px-6 py-3">Email</th>
                  <th className="px-6 py-3">Tags</th>
                  <th className="px-6 py-3">Attributes</th>
                  <th className="px-6 py-3 text-right">Opted Out</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {contacts.map((contact) => {
                  const isToggling = togglingIds.has(contact._id);
                  const attrEntries = Object.entries(contact.attributes ?? {});

                  return (
                    <tr
                      key={contact._id}
                      className="transition hover:bg-slate-50/70"
                    >
                      <td className="whitespace-nowrap px-6 py-4 font-medium text-slate-900">
                        {contact.name}
                      </td>
                      <td className="whitespace-nowrap px-6 py-4 text-slate-600">
                        {contact.email}
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex flex-wrap gap-1">
                          {contact.tags.length === 0 ? (
                            <span className="text-xs text-slate-400">—</span>
                          ) : (
                            contact.tags.map((tag) => (
                              <span
                                key={tag}
                                className="rounded bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700"
                              >
                                {tag}
                              </span>
                            ))
                          )}
                        </div>
                      </td>
                      <td className="px-6 py-4 text-xs text-slate-600">
                        {attrEntries.length === 0 ? (
                          <span className="rounded bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700">
                            No attributes
                          </span>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {attrEntries.map(([key, value]) => (
                              <span
                                key={key}
                                className="rounded bg-slate-100 px-2 py-0.5 text-[11px] text-slate-700"
                              >
                                {key}: <strong>{value}</strong>
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-6 py-4 text-right">
                        <div className="inline-flex items-center gap-2.5">
                          <span
                            className={`text-xs font-medium ${
                              contact.optedOut
                                ? 'text-rose-600'
                                : 'text-emerald-700'
                            }`}
                          >
                            {isToggling
                              ? 'Saving...'
                              : contact.optedOut
                                ? 'Opted out'
                                : 'Active'}
                          </span>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={contact.optedOut}
                            aria-label={`Toggle opt-out for ${contact.email}`}
                            disabled={isToggling}
                            onClick={() => void handleToggleOptOut(contact)}
                            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:opacity-60 ${
                              contact.optedOut ? 'bg-rose-500' : 'bg-slate-200'
                            }`}
                          >
                            <span
                              className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
                                contact.optedOut
                                  ? 'translate-x-5'
                                  : 'translate-x-0'
                              }`}
                            />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add Contact Modal */}
      {showModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-contact-title"
        >
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="mb-5 flex items-center justify-between">
              <h3
                id="add-contact-title"
                className="text-lg font-semibold text-slate-900"
              >
                Add Contact
              </h3>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                ✕
              </button>
            </div>

            {formError && (
              <div
                role="alert"
                className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700"
              >
                {formError}
              </div>
            )}

            <form onSubmit={handleCreateContact} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700">
                  Name *
                </label>
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Jane Doe"
                  className="mt-1 block w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700">
                  Email *
                </label>
                <input
                  type="email"
                  required
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  placeholder="jane@example.com"
                  className="mt-1 block w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700">
                  Tags (comma-separated)
                </label>
                <input
                  type="text"
                  value={newTags}
                  onChange={(e) => setNewTags(e.target.value)}
                  placeholder="vip, appointment"
                  className="mt-1 block w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700">
                  Appointment Date Attribute (<code>{`{{date}}`}</code>)
                </label>
                <input
                  type="date"
                  value={newDate}
                  onChange={(e) => setNewDate(e.target.value)}
                  className="mt-1 block w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600">
                    Optional extra key
                  </label>
                  <input
                    type="text"
                    value={newExtraKey}
                    onChange={(e) => setNewExtraKey(e.target.value)}
                    placeholder="company"
                    className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600">
                    Value
                  </label>
                  <input
                    type="text"
                    value={newExtraValue}
                    onChange={(e) => setNewExtraValue(e.target.value)}
                    placeholder="Acme"
                    className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:opacity-60"
                >
                  {creating && <Spinner className="h-4 w-4 text-white" />}
                  {creating ? 'Adding...' : 'Add Contact'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AppShell>
  );
}
