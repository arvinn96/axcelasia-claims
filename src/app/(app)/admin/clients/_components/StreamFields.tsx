import { Field, Input, Select } from "@/components/ui";
import { unassignedLeadership, type StreamLeadership } from "@/lib/admin/stream-leadership";

export type StreamPerson = { id: number; name: string; title: string | null; active: boolean };

function PersonField({ name, label, selected, people }: { name: keyof StreamLeadership; label: string; selected: number | null; people: StreamPerson[] }) {
  const options = people.filter((person) => person.active || person.id === selected);
  return (
    <Field label={label}>
      <Select name={name} defaultValue={selected ?? ""}>
        <option value="">Unassigned</option>
        {selected != null && !options.some((person) => person.id === selected) ? <option value={selected}>Unavailable person</option> : null}
        {options.map((person) => (
          <option key={person.id} value={person.id}>
            {person.name}{person.title ? ` · ${person.title}` : ""}{person.active ? "" : " (inactive)"}
          </option>
        ))}
      </Select>
    </Field>
  );
}

export function StreamFields({ name, leadership = unassignedLeadership, people }: { name?: string; leadership?: StreamLeadership; people: StreamPerson[] }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label={name === undefined ? "New stream name" : "Stream name"} required className="sm:col-span-2">
        <Input name="name" required defaultValue={name} />
      </Field>
      <PersonField name="managerId" label="Manager in charge" selected={leadership.managerId} people={people} />
      <PersonField name="directorId" label="Director in charge" selected={leadership.directorId} people={people} />
    </div>
  );
}
