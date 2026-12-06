export function PageHeader({
  title,
  description,
  hideOnMobile = false
}: {
  title: string;
  description?: string;
  /** Keeps the heading for assistive technology; shows it visually from sm up. */
  hideOnMobile?: boolean;
}) {
  return (
    <div className={hideOnMobile ? "sr-only mb-6 sm:not-sr-only" : "mb-6"}>
      <h1 className="font-display text-2xl font-medium tracking-normal">
        {title}
      </h1>
      {description ? (
        <p className="mt-1 text-sm text-muted-foreground">{description}</p>
      ) : null}
    </div>
  );
}
