import "./marketing.css";

// The marketing site has its own stylesheet (scoped under .mk, so the app's dense styles cannot leak in and these
// cannot leak out) and no app shell, session lookup or app providers. It shares the colour tokens and font
// variables from app/globals.css and app/layout.tsx.
export default function MarketingLayout({ children }: { children: React.ReactNode }) {
  return <div className="mk">{children}</div>;
}
