import { useComputer } from "@matter/sdk/window";
import { Button, Tooltip } from "@matter/ui";
import { Icon } from "./icons.js";

/** The window's New tab, beside the sidebar's search and across the top: the
 * window's own computer's, off while it isn't reached, saying so on hover. */
export function NewTab({ className, onNew }: { className?: string; onNew(): void }) {
  const computer = useComputer();
  const away = computer?.reached === false;
  return (
    <Tooltip label={away ? `New tab, once ${computer.name} is back` : "New tab"}>
      <Button
        type="button"
        className={className}
        aria-label="New tab"
        disabled={away}
        onClick={onNew}
        icon={<Icon name="plus" />}
      />
    </Tooltip>
  );
}
