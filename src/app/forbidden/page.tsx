import { LinkButton } from "@/components/ui";

export default function Forbidden() {
  return (
    <div className="mx-auto mt-24 max-w-md rounded-lg border border-slate-200 bg-white p-8 text-center shadow-sm">
      <h1 className="text-xl font-semibold">You don&apos;t have access to that page</h1>
      <p className="mt-2 text-sm text-slate-600">Ask an administrator if you think you should.</p>
      <div className="mt-5 flex justify-center"><LinkButton href="/">Back to home</LinkButton></div>
    </div>
  );
}
