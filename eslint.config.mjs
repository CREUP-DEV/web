// @ts-check
import withNuxt from './.nuxt/eslint.config.mjs'
import eslintConfigPrettier from 'eslint-config-prettier/flat'

export default withNuxt([
  // oxfmt formats (`pnpm format`); this turns off the layout rules that would fight its output.
  eslintConfigPrettier,
  // @nuxt/eslint applies unanchored ignore globs (e.g. `public/**`, `data/**`) that also
  // wrongly exclude server/utils/public and drizzle/seed (both linted, imported TS) from
  // linting. Re-include them.
  { ignores: ['!**/server/utils/public/**', '!**/drizzle/seed/**'] },
])
