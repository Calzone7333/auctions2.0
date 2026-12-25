import { useRef, useState } from 'react';

/**
 * Form state shared by the account and contact forms.
 *
 *   const form = useForm({ initialValues, validate, onSubmit });
 *   <form onSubmit={form.handleSubmit}> <Input {...form.field('email')} /> …
 *
 * - validate(values) → { field: message } for invalid fields only (client-side, instant feedback).
 * - A field's error shows after it is blurred or after the first submit attempt.
 * - Server errors (form.setServerErrors) win over client errors and clear when that field changes.
 * - onSubmit(values) runs only when the form is valid, never twice at once; it handles its own API errors.
 */
export function useForm({ initialValues, validate = () => ({}), onSubmit }) {
  const [values, setValues] = useState(initialValues);
  const [touched, setTouched] = useState({});
  const [attempted, setAttempted] = useState(false);
  const [serverErrors, setServerErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const inFlight = useRef(false);

  const errors = validate(values);
  const isValid = Object.keys(errors).length === 0;
  const errorFor = (name) => serverErrors[name] || ((touched[name] || attempted) ? errors[name] ?? '' : '');

  const setValue = (name, value) => {
    setValues((v) => ({ ...v, [name]: value }));
    setServerErrors((s) => (s[name] ? Object.fromEntries(Object.entries(s).filter(([k]) => k !== name)) : s));
  };

  /** Props for an Input / PasswordInput / Select bound to `name`. */
  const field = (name) => ({
    name,
    value: values[name] ?? '',
    onChange: (e) => setValue(name, e.target.value),
    onBlur: () => setTouched((t) => (t[name] ? t : { ...t, [name]: true })),
    error: errorFor(name),
  });

  const handleSubmit = async (e) => {
    e?.preventDefault?.();
    setAttempted(true);
    if (!isValid || inFlight.current) return;
    inFlight.current = true;
    setSubmitting(true);
    setServerErrors({});
    try {
      await onSubmit(values);
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  };

  const reset = (next = initialValues) => {
    setValues(next); setTouched({}); setAttempted(false); setServerErrors({});
  };

  return { values, setValues, setValue, errors, isValid, errorFor, field, attempted, submitting, serverErrors, setServerErrors, handleSubmit, reset };
}
