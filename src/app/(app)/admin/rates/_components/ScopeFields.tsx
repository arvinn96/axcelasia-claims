"use client";
import { useState } from "react";
import { Field, Select, cx } from "@/components/ui";

/** Level plus the client or job code it applies to. Only the matching picker is shown; both stay in the form. */
export function ScopeFields({ clients, jobs }: { clients: Array<{ id: number; name: string }>; jobs: Array<{ id: number; label: string }> }) {
  const [level, setLevel] = useState("firm");
  return (
    <>
      <Field label="Applies to" required>
        <Select name="level" value={level} onChange={(e) => setLevel(e.target.value)}>
          <option value="firm">Every client (firm rate)</option>
          <option value="client">One client</option>
          <option value="job">One job code</option>
        </Select>
      </Field>
      <div className={cx(level !== "client" && "hidden")}>
        <Field label="Client" required>
          <Select name="clientId" defaultValue="" required={level === "client"}>
            <option value="">Choose a client</option>
            {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
      </div>
      <div className={cx(level !== "job" && "hidden")}>
        <Field label="Job code" required>
          <Select name="jobCodeId" defaultValue="" required={level === "job"}>
            <option value="">Choose a job code</option>
            {jobs.map((j) => <option key={j.id} value={j.id}>{j.label}</option>)}
          </Select>
        </Field>
      </div>
      {level === "firm" ? <div className="hidden sm:block" /> : null}
    </>
  );
}
