export function DropSwitch({
  label,
  checked,
  change,
  disabled = false,
}: {
  label: string;
  checked: boolean;
  change: (on: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      className="drop-switch"
      onClick={(e) => {
        if (!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
          e.currentTarget
            .querySelector("i")
            ?.animate?.(
              [
                { scale: "1" },
                { scale: "1.38 .77", offset: 0.28 },
                { scale: ".88 1.13", offset: 0.62 },
                { scale: "1" },
              ],
              { duration: 430, easing: "ease-out" },
            );
        }
        change(!checked);
      }}
    >
      {label}
      <span aria-hidden="true">
        <i />
      </span>
    </button>
  );
}
