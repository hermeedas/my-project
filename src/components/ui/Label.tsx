"use client";

import * as LabelPrimitive from "@radix-ui/react-label";
import { forwardRef, type ComponentPropsWithoutRef } from "react";

interface LabelProps extends ComponentPropsWithoutRef<typeof LabelPrimitive.Root> {
  className?: string;
}

const Label = forwardRef<HTMLLabelElement, LabelProps>(({ className = "", ...props }, ref) => (
  <LabelPrimitive.Root ref={ref} className={`text-sm font-medium text-text-secondary ${className}`} {...props} />
));

Label.displayName = "Label";
export { Label, type LabelProps };
