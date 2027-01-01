/** @type {import('jest').Config} */
module.exports = {
    preset: 'ts-jest',
    testEnvironment: 'node',
    roots: ['<rootDir>/tests'],
    testMatch: ['**/*.test.ts'],
    setupFiles: ['<rootDir>/tests/setup.ts'],
    testTimeout: 10_000,
    restoreMocks: true,
    testPathIgnorePatterns: ['/tests/fixtures/'],
    transform: {
        '^.+\\.tsx?$': ['ts-jest', { tsconfig: { module: 'commonjs', moduleResolution: 'node10' } }],
        // ESM-only dependencies of @langchain/google; everything else in node_modules stays untransformed.
        'node_modules/(eventsource-parser|jose)/.+\\.js$': ['ts-jest', { tsconfig: { module: 'commonjs', moduleResolution: 'node10', allowJs: true }, diagnostics: false }],
    },
    transformIgnorePatterns: ['/node_modules/(?!(eventsource-parser|jose)/)'],
    collectCoverageFrom: ['src/**/*.ts', '!src/**/*.d.ts', '!src/index.ts'],
};
