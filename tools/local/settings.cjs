// Overrides merged into the respective web, filestore and CLSI defaults.
module.exports = {
  path: {
    uploadFolder: process.env.UPLOAD_FOLDER,
    dumpFolder: process.env.DUMP_FOLDER,
  },
  clsi: { serveOutputFiles: true, optimisePdf: false },
  apis: { clsi: { downloadHost: 'http://127.0.0.1:3013' } },
}

if (process.env.OVERLEAF_INVITE_TOKEN_SECRET) {
  module.exports.projectInviteEncryptorOptions = {
    cipherLabel: '2026.3-v3',
    cipherPasswords: {
      '2026.3-v3': process.env.OVERLEAF_INVITE_TOKEN_SECRET,
    },
  }
}
