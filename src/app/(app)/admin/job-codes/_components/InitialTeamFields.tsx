"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { ChevronDown } from "lucide-react";
import { Button, Field, Input, Select, cx } from "@/components/ui";

export type TeamPerson = { id: number; name: string; email: string | null };

export function InitialTeamFields({ people, roles }: { people: TeamPerson[]; roles: Record<string, string> }) {
  const inputId = useId();
  const listId = `${inputId}-people`;
  const input = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState<TeamPerson[]>([]);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(-1);

  const selectedIds = new Set(selected.map((person) => person.id));
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = people.filter((person) => {
    const searchable = `${person.name} ${person.email ?? ""}`.toLowerCase();
    return !selectedIds.has(person.id) && words.every((word) => searchable.includes(word));
  });
  const active = matches[highlighted];
  const activeId = open && active ? `${listId}-${active.id}` : undefined;

  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: "nearest" });
  }, [activeId]);

  if (!people.length) return <p className="text-sm text-slate-600">Add an active person in People to set up a project team.</p>;

  function close() {
    setOpen(false);
    setHighlighted(-1);
  }

  function choose(person: TeamPerson) {
    setSelected((current) => current.some(({ id }) => id === person.id) ? current : [...current, person]);
    setQuery("");
    setHighlighted(-1);
    input.current?.focus({ preventScroll: true });
    setOpen(true);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape" && open) {
      event.preventDefault();
      close();
    } else if (event.key === "Enter") {
      event.preventDefault();
      const choice = active ?? (matches.length === 1 ? matches[0] : undefined);
      if (open && choice) choose(choice);
      else setOpen(true);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      if (!matches.length) return;
      setHighlighted((current) => event.key === "ArrowDown" ? (current + 1) % matches.length : current <= 0 ? matches.length - 1 : current - 1);
    }
  }

  return (
    <div className="space-y-3">
      <div className="relative" onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) close();
      }}>
        <label htmlFor={inputId} className="mb-1.5 block text-sm font-medium text-slate-700">Find people</label>
        <div className="relative">
          <Input
            ref={input}
            id={inputId}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls={open ? listId : undefined}
            aria-activedescendant={activeId}
            autoComplete="off"
            spellCheck={false}
            placeholder="Type a name or email"
            value={query}
            className="pr-11"
            onFocus={() => setOpen(true)}
            onClick={() => setOpen(true)}
            onChange={(event) => {
              setQuery(event.target.value);
              setHighlighted(-1);
              setOpen(true);
            }}
            onKeyDown={onKeyDown}
          />
          <button
            type="button"
            className="absolute inset-y-0 right-0 inline-flex w-10 items-center justify-center rounded-r-lg text-slate-600 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-brand-500"
            aria-label={open ? "Hide people" : "Show people"}
            aria-expanded={open}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              if (open) close();
              else {
                input.current?.focus();
                setOpen(true);
              }
            }}
          >
            <ChevronDown className={cx("h-4 w-4", open && "rotate-180")} aria-hidden="true" />
          </button>
        </div>
        {open ? (
          <div className="absolute inset-x-0 top-full z-20 mt-1 overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg">
            <ul id={listId} role="listbox" aria-label="Available people" className="max-h-56 overflow-y-auto overscroll-contain">
              {matches.map((person, index) => (
                <li
                  key={person.id}
                  id={`${listId}-${person.id}`}
                  role="option"
                  aria-selected={index === highlighted}
                  className={cx("cursor-pointer px-3 py-2 hover:bg-brand-50", index === highlighted && "bg-brand-50")}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => choose(person)}
                >
                  <div className="text-sm font-medium text-slate-900">{person.name}</div>
                  <div className="truncate text-xs text-slate-500">{person.email}</div>
                </li>
              ))}
            </ul>
            {!matches.length ? (
              <p role="status" className="px-3 py-3 text-sm text-slate-600">{selected.length === people.length ? "Everyone available is already on the team." : "No people match your search."}</p>
            ) : null}
          </div>
        ) : null}
      </div>
      <span aria-live="polite" className="sr-only">{selected.length} {selected.length === 1 ? "person" : "people"} selected</span>
      {selected.length ? (
        <ul aria-label="Selected project team" className="space-y-2">
          {selected.map((person) => (
            <li key={person.id} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-end gap-x-3 gap-y-2 rounded-lg border border-slate-200 bg-slate-50/50 px-3 py-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(8rem,0.65fr)_auto]">
              <input type="hidden" name="teamUserId" value={person.id} />
              <div className="col-span-2 min-w-0 self-center sm:col-span-1">
                <div className="text-sm font-medium text-slate-900">{person.name}</div>
                <div className="truncate text-xs text-slate-500">{person.email}</div>
              </div>
              <Field label="Role">
                <Select name="teamRole" aria-label={`Role for ${person.name}`} defaultValue="member">
                  {Object.entries(roles).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </Select>
              </Field>
              <Button
                type="button"
                variant="ghost"
                aria-label={`Remove ${person.name}`}
                onClick={() => setSelected((current) => current.filter(({ id }) => id !== person.id))}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
