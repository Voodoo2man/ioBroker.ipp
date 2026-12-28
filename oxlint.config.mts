import config from '@iobroker/ox-config';

export default {
    ...config,
    ignorePatterns: [
        '.dev-server/',
        '.vscode/',
        'build/',
        '.test-build/',
        'dist/',
        'admin/words.js',
        'admin/admin.d.ts',
        'admin/blockly.js',
        '**/adapter-config.d.ts',
        'widgets/**/*.js',
    ],
    overrides: [
        { files: ['**/*.ts'], rules: { 'jsdoc/require-param': 'off' } },
    ],
};
