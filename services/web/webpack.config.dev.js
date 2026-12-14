const { merge } = require('webpack-merge')
const MiniCssExtractPlugin = require('mini-css-extract-plugin')
const base = require('./webpack.config')

module.exports = merge(base, {
  mode: 'development',
  devtool: process.env.SOURCE_MAPS === 'true' ? 'source-map' : false,
  output: { filename: 'js/[name].js' },
  optimization: { chunkIds: 'deterministic' },
  plugins: [new MiniCssExtractPlugin({ filename: 'stylesheets/[name].css' })],
  devServer: {
    host: '127.0.0.1',
    port: 3808,
    // Web serves public/ and all routes outside the in-memory bundle.
    static: false,
    setupMiddlewares(middlewares) {
      // Keep session cookies and the Socket.IO origin on the same host.
      middlewares.unshift({
        name: 'local-origin',
        middleware(req, res, next) {
          if (req.headers.host !== 'localhost:3808') return next()
          res.redirect(307, 'http://127.0.0.1:3808' + req.originalUrl)
        },
      })
      return middlewares
    },
    proxy: [
      {
        context: ['/socket.io'],
        target: 'http://127.0.0.1:3026',
        ws: true,
      },
      { context: () => true, target: 'http://127.0.0.1:3000' },
    ],
  },
  stats: 'errors-warnings',
})
