/** Explicit exception for synthetic loopback HTTP fixtures; adapter guards reject it outside tests. */
export const localHttpFixture = { allowInsecureLocalhostForTests: true } as const;
