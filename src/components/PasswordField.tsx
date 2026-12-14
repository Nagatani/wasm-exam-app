import { useState } from 'react';

interface PasswordFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  minLength?: number;
  required?: boolean;
  invalid?: boolean;
  describedBy?: string;
}

/**
 * Password input with a show/hide toggle. Shared by the login and signup
 * forms so the toggle behaves identically in both (and the signup form gets
 * it on both the password and confirm fields without duplicating markup).
 */
export function PasswordField({
  id,
  label,
  value,
  onChange,
  autoComplete,
  minLength,
  required,
  invalid,
  describedBy,
}: PasswordFieldProps) {
  const [visible, setVisible] = useState(false);

  return (
    <div className="mb-4">
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          type={visible ? 'text' : 'password'}
          className="input input--lg w-full pr-14"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          minLength={minLength}
          required={required}
          aria-invalid={invalid}
          aria-describedby={describedBy}
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-pressed={visible}
          aria-label={visible ? 'パスワードを隠す' : 'パスワードを表示'}
          className="link absolute inset-y-0 right-0 px-3 text-xs font-bold"
        >
          {visible ? '隠す' : '表示'}
        </button>
      </div>
    </div>
  );
}
