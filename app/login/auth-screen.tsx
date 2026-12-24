import type { ReactNode } from "react";
import { Icon } from "../components/ui-icon";

/** Shared frame for the sign-in pages. */
export default function AuthScreen({
  title,
  intro,
  children,
}: {
  title: string;
  intro: string;
  children: ReactNode;
}) {
  return (
    <main className="auth-screen">
      <aside className="auth-story">
        <div className="app-name">
          <span className="brand-mark">
            <Icon name="wallet" size={24} />
          </span>
          finbot<span className="brand-dot">.</span>
        </div>
        <div className="auth-story-content">
          <h2>
            Small moments.
            <br />A clearer picture.
          </h2>
          <p>
            A coffee, a journey, a little something for yourself. Give everyday
            spending a place to belong.
          </p>
        </div>
        <small>Your money. Your perspective.</small>
      </aside>
      <div className="auth-form-wrap">
        <section>
          <p className="eyebrow">WELCOME TO FINBOT</p>
          <h1>{title}</h1>
          <p className="muted">{intro}</p>
          {children}
          <p className="auth-footnote">
            A personal space for your expenses. No bank connection required.
          </p>
        </section>
      </div>
    </main>
  );
}
