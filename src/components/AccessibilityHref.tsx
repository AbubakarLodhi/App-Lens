import { resolveHref } from "../services/urlUtils";

interface AccessibilityHrefProps {
  href: string;
  baseUrl: string;
  className?: string;
}

export default function AccessibilityHref({ href, baseUrl, className }: AccessibilityHrefProps) {
  const resolved = resolveHref(href, baseUrl);

  if (!resolved) {
    return <code className={className}>{href}</code>;
  }

  return (
    <a
      href={resolved}
      target="_blank"
      rel="noopener noreferrer"
      className={`a11y-href-link${className ? ` ${className}` : ""}`}
    >
      {href}
    </a>
  );
}
