import React from 'react';
import { cn } from '@/utils';

interface SectionLabelProps {
  children: React.ReactNode;
  className?: string;
}

export function SectionLabel({ children, className }: SectionLabelProps) {
  return (
    <span className={cn('section-label', className)}>
      {children}
    </span>
  );
}

interface PageHeaderProps {
  label: string;
  title: string;
  description?: string;
  className?: string;
  actions?: React.ReactNode;
}

export function PageHeader({ label, title, description, className, actions }: PageHeaderProps) {
  return (
    <header className={cn('mb-8', className)}>
      <SectionLabel className="mb-2 block">{label}</SectionLabel>
      <div className="flex items-start justify-between gap-6">
        <div className="min-w-0">
          <h1 className="page-title">{title}</h1>
          {description && (
            <p className="mt-2 max-w-xl text-[15px] leading-relaxed text-muted-foreground">
              {description}
            </p>
          )}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}
