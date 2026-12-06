import type { ComponentChildren } from "preact";

export function Table({ children, scroll }: { children: ComponentChildren; scroll?: boolean }) {
  return (
    <div class={`admin-table-wrap${scroll ? " admin-scroll" : ""}`}>
      <table class="admin-table">{children}</table>
    </div>
  );
}

export function Section({ title, children }: { title: string; children: ComponentChildren }) {
  return (
    <section class="admin-section">
      <h2 class="t-title2">{title}</h2>
      {children}
    </section>
  );
}
