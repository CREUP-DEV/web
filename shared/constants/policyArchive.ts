import { ELECTION_PROPOSALS_ELECTION_DATE, ELECTION_PROPOSALS_PATH } from './electionProposals'

/** Index of the policy archive: documents and campaigns kept published once their moment passed. */
export const POLICY_ARCHIVE_PATH = '/politica/archivo'

export interface PolicyArchiveEntry {
  /** Key of the entry's text under `policyArchive.entries` in the locale files. */
  key: string
  path: string
  /** Date the document belongs to (`YYYY-MM-DD`), shown on its card. */
  date: string
  icon: string
}

/** The archive's entries, newest first. Each page lives under `app/pages/politica/archivo/`. */
export const POLICY_ARCHIVE_ENTRIES = [
  {
    key: 'generalElection2026',
    path: ELECTION_PROPOSALS_PATH,
    date: ELECTION_PROPOSALS_ELECTION_DATE,
    icon: 'i-tabler-checklist',
  },
] as const satisfies readonly PolicyArchiveEntry[]
