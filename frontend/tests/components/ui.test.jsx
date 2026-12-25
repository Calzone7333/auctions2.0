// Shared UI building blocks: Modal, ConfirmDialog, Toast, Breadcrumbs, useForm, useDismiss.
import { describe, test, expect, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { Breadcrumbs, ConfirmDialog, Input, Modal, ToastProvider, useToast } from '@/components/ui';
import { useForm } from '@/hooks/useForm';
import { useDismiss } from '@/hooks/useDismiss';
import { fieldErrorsFrom, prerequisitesFrom } from '@/utils/apiErrors';

describe('Modal', () => {
  test('labelled dialog; focus moves in; Escape and backdrop close it; focus returns to the opener', async () => {
    const user = userEvent.setup();
    function Host() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>Open</button>
          <Modal open={open} onClose={() => setOpen(false)} title="Log in" description="To see details">
            <input aria-label="Email" />
          </Modal>
        </>
      );
    }
    render(<Host />);
    const opener = screen.getByRole('button', { name: 'Open' });
    await user.click(opener);
    const dialog = screen.getByRole('dialog', { name: 'Log in' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-describedby')).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Email')));
    expect(document.body.style.overflow).toBe('hidden');

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(document.body.style.overflow).toBe('');

    await user.click(opener);
    fireEvent.mouseDown(screen.getByRole('dialog').parentElement);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('ConfirmDialog', () => {
  test('confirm and cancel call back; it cannot be dismissed while busy', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn(); const onCancel = vi.fn();
    const { rerender } = render(<ConfirmDialog open title="Sign out everywhere?" message="All devices." confirmLabel="Sign out" tone="danger" onConfirm={onConfirm} onCancel={onCancel} />);
    expect(screen.getByRole('alertdialog', { name: 'Sign out everywhere?' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);

    rerender(<ConfirmDialog open busy title="Sign out everywhere?" confirmLabel="Sign out" onConfirm={onConfirm} onCancel={onCancel} />);
    await user.keyboard('{Escape}');
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Cancel' }).disabled).toBe(true);
  });
});

describe('Toast', () => {
  function Trigger() {
    const toast = useToast();
    return (
      <>
        <button type="button" onClick={() => toast.success('Saved to your properties.')}>ok</button>
        <button type="button" onClick={() => toast.error("Can't reach the server.")}>fail</button>
      </>
    );
  }

  test('shows success as status and errors as alert; dismiss button removes it', async () => {
    const user = userEvent.setup();
    render(<ToastProvider><Trigger /></ToastProvider>);
    await user.click(screen.getByRole('button', { name: 'ok' }));
    expect(screen.getByRole('status').textContent).toMatch(/Saved to your properties/);
    await user.click(screen.getByRole('button', { name: 'fail' }));
    expect(screen.getByRole('alert').textContent).toMatch(/Can't reach the server/);
    await user.click(screen.getAllByRole('button', { name: 'Dismiss' })[0]);
    expect(screen.queryByText(/Saved to your properties/)).toBeNull();
  });

  test('disappears on its own after the duration', () => {
    vi.useFakeTimers();
    try {
      render(<ToastProvider duration={1000}><Trigger /></ToastProvider>);
      fireEvent.click(screen.getByRole('button', { name: 'ok' }));
      expect(screen.queryByText(/Saved to your properties/)).toBeTruthy();
      act(() => { vi.advanceTimersByTime(1100); });
      expect(screen.queryByText(/Saved to your properties/)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  test('useToast outside a provider is a safe no-op', async () => {
    const user = userEvent.setup();
    render(<Trigger />);
    await user.click(screen.getByRole('button', { name: 'ok' }));
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('Breadcrumbs', () => {
  test('Home first, links for ancestors, aria-current on the page', () => {
    render(<MemoryRouter><Breadcrumbs items={[{ label: 'Auctions', to: '/auctions' }, { label: 'Flat in Kattupakkam' }]} /></MemoryRouter>);
    const nav = screen.getByRole('navigation', { name: 'Breadcrumb' });
    const links = nav.querySelectorAll('a');
    expect([...links].map((a) => a.getAttribute('href'))).toEqual(['/', '/auctions']);
    expect(screen.getByText('Flat in Kattupakkam').getAttribute('aria-current')).toBe('page');
  });
});

describe('useForm', () => {
  function Form({ onSubmit }) {
    const form = useForm({
      initialValues: { email: '' },
      validate: (v) => (v.email.includes('@') ? {} : { email: 'Enter your email address.' }),
      onSubmit,
    });
    return (
      <form onSubmit={form.handleSubmit} noValidate>
        <Input label="Email" {...form.field('email')} />
        <button type="submit">Send</button>
        <button type="button" onClick={() => form.setServerErrors({ email: 'Server says no.' })}>server</button>
      </form>
    );
  }

  test('errors appear on blur or submit, not while typing; submit only when valid; server errors clear on change', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn(async () => {});
    render(<Form onSubmit={onSubmit} />);
    const input = screen.getByLabelText('Email');
    await user.type(input, 'a');
    expect(screen.queryByText('Enter your email address.')).toBeNull();
    await user.tab();
    expect(screen.getByText('Enter your email address.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(onSubmit).not.toHaveBeenCalled();

    await user.type(input, '@b.co');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(onSubmit).toHaveBeenCalledWith({ email: 'a@b.co' });

    await user.click(screen.getByRole('button', { name: 'server' }));
    expect(screen.getByText('Server says no.')).toBeTruthy();
    await user.type(input, 'm');
    expect(screen.queryByText('Server says no.')).toBeNull();
  });

  test('a second submit while the first is running is ignored', async () => {
    const user = userEvent.setup();
    let release;
    const onSubmit = vi.fn(() => new Promise((r) => { release = r; }));
    render(<Form onSubmit={onSubmit} />);
    await user.type(screen.getByLabelText('Email'), 'a@b.co');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    await act(async () => release());
  });
});

describe('useDismiss', () => {
  test('outside press and Escape close; inside press does not', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    function Pop() {
      const ref = useRef(null);
      useDismiss(ref, true, onClose);
      return <><div ref={ref}><button type="button">inside</button></div><button type="button">outside</button></>;
    }
    render(<Pop />);
    await user.click(screen.getByRole('button', { name: 'inside' }));
    expect(onClose).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'outside' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe('apiErrors', () => {
  test('field errors are limited to the form fields; prerequisites are extracted', () => {
    const err = { details: [{ field: 'email', issue: 'bad' }, { field: 'email', issue: 'second' }, { field: 'role', issue: 'x' }, { field: 'prerequisite', issue: 'JWT secret' }] };
    expect(fieldErrorsFrom(err, ['email', 'password'])).toEqual({ email: 'bad' });
    expect(prerequisitesFrom(err)).toEqual(['JWT secret']);
    expect(fieldErrorsFrom(undefined, ['email'])).toEqual({});
  });
});
