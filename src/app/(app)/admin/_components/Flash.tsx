import { Notice } from "@/components/ui";

/** Shows ?error= and ?ok= messages set by admin actions. */
export function Flash({ error, ok }: { error?: string; ok?: string }) {
  return (
    <>
      {error ? <Notice tone="error">{error}</Notice> : null}
      {ok ? <Notice tone="success">{ok}</Notice> : null}
    </>
  );
}

export type Msg = { error?: string; ok?: string };
