import React, { useId } from 'react';

interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  error?: string;
  options: Array<{ value: string; label: string }>;
}

export default function Select({ label, error, options, className = '', id, ...props }: SelectProps) {
  const generatedId = useId();
  const controlId = id ?? generatedId;
  return (
    <div className="flex flex-col">
      {label && (
        <label htmlFor={controlId} className="block text-sm font-medium text-gray-700 mb-1">
          {label}
        </label>
      )}
      <select
        id={controlId}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? controlId + "-error" : undefined}
        className={`px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none ${
          error ? 'border-red-500' : ''
        } ${className}`}
        {...props}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {error && <p id={controlId + "-error"} className="mt-1 text-sm text-red-600">{error}</p>}
    </div>
  );
}
