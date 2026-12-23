// The values the prompt-library pane keeps in $.state, for this session.

/** A profile name from the library's profiles.json, or 'all' for the whole library. */
export type ProfileName = string;

declare module 'claude-code' {
  interface PluginState {
    'prompt-library': {
      /** The library directory the pane reads; '' until one is found or chosen. */
      dir: string;
      /** The profile whose prompts the list shows; 'all' for the whole library. */
      profile: ProfileName;
      /** The search text. */
      query: string;
      /** The id of the prompt whose details are open; '' for none. */
      open: string;
      /** How many times the library was read, so drawings read it again after each read. */
      loads: number;
      /** Why there is no library to show; '' when there is one. */
      problem: string;
    };
  }
}
