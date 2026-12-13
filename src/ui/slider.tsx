import { forwardRef, type CSSProperties, type InputHTMLAttributes } from 'react';
import { cn } from '../lib/utils';

export interface SliderProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'value' | 'onChange'
> {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onValueChange?: (value: number) => void;
}

const Slider = forwardRef<HTMLInputElement, SliderProps>(
  ({ value, min = 0, max = 100, step = 1, onValueChange, className, style, ...props }, ref) => {
    const pct = max > min ? ((value - min) / (max - min)) * 100 : 0;
    const clamped = Math.min(100, Math.max(0, pct));
    return (
      <input
        ref={ref}
        type="range"
        className={cn('n-range', className)}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onValueChange?.(Number(e.target.value))}
        style={{ '--fill': `${clamped}%`, ...(style as CSSProperties) } as CSSProperties}
        {...props}
      />
    );
  },
);
Slider.displayName = 'Slider';

export { Slider };
