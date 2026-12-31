import React, { useId } from 'react';

interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
}

export default function Input({ label, error, className = '', id, ...props }: InputProps) {
  const generatedId = useId();
  const controlId = id ?? generatedId;
  return (
    <div className="flex flex-col min-w-0">
      {label && (
        <label htmlFor={controlId} className="block text-sm font-medium text-gray-700 mb-1">
          {label}
        </label>
      )}
      <input
        id={controlId}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? controlId + "-error" : undefined}
        className={`min-w-0 w-full min-h-[40px] px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-teal-600 focus:border-transparent outline-none disabled:bg-slate-50 ${
          error ? 'border-red-500' : ''
        } ${className}`}
        {...props}
      />
      {error && <p id={controlId + "-error"} className="mt-1 text-sm text-red-600">{error}</p>}
    </div>
  );
}
