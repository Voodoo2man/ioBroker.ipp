import config from '@iobroker/ox-config/oxfmt.config.mjs';

export default {
    ...config,
    ignorePatterns: [
        ...config.ignorePatterns,
        '.dev-server/',
        'build/',
        '.test-build/',
        'dist/',
        'admin/words.js',
        'admin/admin.d.ts',
        'admin/blockly.js',
        '**/adapter-config.d.ts',
        'widgets/**/*.js',
    ],
};
