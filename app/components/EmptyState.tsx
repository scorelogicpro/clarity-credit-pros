/**
 * Empty state for app pages: what will appear here, how it gets
 * there, and the one action that moves things forward.
 */
import Link from "next/link";

export default function EmptyState({
  title,
  body,
  steps,
  action,
}: {
  title: string;
  body: string;
  steps?: string[];
  action?: { label: string; href: string };
}) {
  return (
    <section className="ce-empty mt-8 rounded-[28px] glass-panel p-6">
      <h2 className="text-xl font-semibold">{title}</h2>
      <p className="mt-2 max-w-2xl text-sm text-chrome">{body}</p>
      {steps && steps.length > 0 && (
        <ol className="ce-empty__steps">
          {steps.map((s, i) => (
            <li key={s}>
              <span aria-hidden="true">{i + 1}</span>
              {s}
            </li>
          ))}
        </ol>
      )}
      {action && (
        <Link href={action.href} className="mt-5 inline-flex rounded-[28px] glass-btn-primary px-5 py-3 font-semibold">
          {action.label}
        </Link>
      )}
    </section>
  );
}
