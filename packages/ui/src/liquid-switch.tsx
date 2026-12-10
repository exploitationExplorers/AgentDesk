import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "./cn";

export interface LiquidSwitchProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "onChange"
> {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}

/** Zero-dependency Apple-inspired tactile glass switch primitive. */
export const LiquidSwitch = forwardRef<HTMLButtonElement, LiquidSwitchProps>(
  ({ checked, onCheckedChange, className, disabled, ...props }, ref) => (
    <button
      ref={ref}
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className={cn("ad-liquid-switch", checked && "is-checked", className)}
      {...props}
    />
  ),
);
LiquidSwitch.displayName = "LiquidSwitch";
