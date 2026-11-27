/**
 * Protocol errors, in a sentence.
 *
 * The authority speaks in codes (`join_rejected`, `not_host`) because a code is
 * what a client can branch on. A person cannot branch on one, so every screen
 * that shows an error runs it through here first: the visitor reads a sentence,
 * and an unfamiliar code still degrades to its words rather than to snake_case.
 */
const ERROR_TEXT: Readonly<Record<string, string>> = {
  not_connected: 'No connection to the room — that action was not sent.',
  unreadable_server_message:
    'The room sent something this client could not read.',
  join_rejected:
    'This room is already past the lobby. A seat can only be taken before the first round.',
  already_joined: 'This seat is already claimed on this connection.',
  not_joined: 'Take a seat before trying that.',
  unknown_player: 'That seat is no longer in the room.',
  not_host: 'Only the host can do that.',
  not_all_ready: 'At least one guest has not marked ready yet.',
  no_challenges_available:
    'The archive has no plates to deal, so the room cannot start.',
  invalid_display_name: 'That display name cannot be used.',
  invalid_config: 'That round count is not one the room accepts.',
  invalid_guess: 'That guess is outside the map or the year range.',
  round_not_active: 'The round has already closed.',
  stale_round: 'That guess belongs to a round that has finished.',
  guess_already_locked: 'Your guess for this round is already filed.',
  round_not_allowed: 'The room is not at a point where that applies.',
  reset_not_allowed: 'A live round cannot be reset.',
  action_not_allowed: 'The room refused that action.',
};

export function describeError(code: string): string {
  return ERROR_TEXT[code] ?? code.replace(/_/g, ' ');
}
