module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'jsdom',
  testPathIgnorePatterns: [
    "/node_modules/",
    "<rootDir>/.claude/worktrees/"
  ],
  modulePathIgnorePatterns: [
    "<rootDir>/.claude/worktrees/"
  ],
  moduleNameMapper: {
    "^obsidian$": "<rootDir>/__mocks__/obsidian.ts"
  }
};
