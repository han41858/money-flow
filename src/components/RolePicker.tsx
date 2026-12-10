import { useId } from 'react';

export function RolePicker<Role extends string>({
  label,
  role,
  options,
  disabled,
  onChange,
}: {
  label: string;
  role: Role;
  options: Record<Role, string>;
  disabled: boolean;
  onChange: (role: Role) => void;
}) {
  const name = useId();
  return (
    <fieldset className="field role-field" disabled={disabled}>
      <legend>{label}</legend>
      <div className="role-picker">
        {(Object.keys(options) as Role[]).map((option) => (
          <label key={option}>
            <input
              type="radio"
              name={name}
              value={option}
              checked={role === option}
              onChange={() => onChange(option)}
            />
            <span>{options[option]}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
