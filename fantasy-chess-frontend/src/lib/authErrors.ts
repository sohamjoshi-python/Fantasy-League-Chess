import { supabase } from './supabase'

export const ACCOUNT_EXISTS_MESSAGE =
  'An account with this email already exists. Sign in or reset your password.'

function readMessage(error: unknown) {
  if (typeof error === 'string') return error
  if (error instanceof Error) return error.message
  if (error && typeof error === 'object' && 'message' in error) {
    const message = (error as { message?: unknown }).message
    if (typeof message === 'string') return message
  }
  return ''
}

export function isAccountExistsError(error: unknown) {
  return /already exists|already registered|already been registered|email.*taken/i.test(
    readMessage(error),
  )
}

export function passwordResetRedirectUrl() {
  const host = window.location.hostname
  if (host === 'fantasyleaguechess.com' || host === 'www.fantasyleaguechess.com') {
    return 'https://fantasyleaguechess.com/reset-password'
  }
  return `${window.location.origin}/reset-password`
}

export async function requestPasswordReset(email: string) {
  const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
    redirectTo: passwordResetRedirectUrl(),
  })
  if (error) throw error
}
