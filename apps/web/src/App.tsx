export default function App() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-archive-paper px-6 py-16">
      <article className="w-full max-w-xl border border-archive-rule bg-archive-paper-deep/40 px-10 py-12">
        <p className="font-archive-mono text-[0.6875rem] uppercase tracking-[0.28em] text-archive-accent">
          Archive · 001
        </p>

        <h1 className="mt-6 font-archive-serif text-4xl leading-tight">
          Hello World
        </h1>

        <p className="mt-4 max-w-prose text-base text-archive-ink-soft">
          A reading room for historical images: look closely, then place what you
          see on the map.
        </p>

        <div className="mt-8 h-px w-16 bg-archive-rule" />
      </article>
    </main>
  );
}
