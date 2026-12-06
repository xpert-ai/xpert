export interface AuthOptions {
  publicSignup: boolean
  providers: { provider: string; displayName: string }[]
  ssoAvailable: boolean
}

export interface SignupInput {
  email: string
  password: string
  confirmPassword: string
  referralCode?: string
}
