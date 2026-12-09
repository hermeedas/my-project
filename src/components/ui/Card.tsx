import { HTMLAttributes, forwardRef } from "react";

interface CardProps extends HTMLAttributes<HTMLDivElement> {
  variant?: "default" | "bordered" | "elevated";
  padding?: "none" | "sm" | "md" | "lg";
  hover?: boolean;
}

const variants = {
  default: "bg-surface",
  bordered: "bg-surface border border-border shadow-card",
  elevated: "bg-surface-elevated border border-border shadow-elevated",
};

const paddings = {
  none: "",
  sm: "p-4",
  md: "p-5 sm:p-6",
  lg: "p-6 sm:p-8",
};

const Card = forwardRef<HTMLDivElement, CardProps>(
  ({ variant = "bordered", padding = "md", hover = false, className = "", ...props }, ref) => {
    return (
      <div
        ref={ref}
        className={`rounded-2xl ${variants[variant]} ${paddings[padding]} ${hover ? "surface-card-hover" : ""} ${className}`}
        {...props}
      />
    );
  }
);

Card.displayName = "Card";
export { Card, type CardProps };
