import { vi, describe, beforeEach, it } from 'vitest'
import sinon from 'sinon'
import path from 'node:path'
const MODULE_PATH = path.join(
  import.meta.dirname,
  '../../../app/js/OutputController'
)

describe('OutputController', () => {
  describe('serveOutputFile', () => {
    beforeEach(async ctx => {
      ctx.params = {
        project_id: '123456789012345678901234',
        user_id: '012345678901234567890123',
        build_id: 'abcd-1234',
        0: 'output.pdf',
      }
      ctx.res = {
        sendFile: sinon.stub(),
        sendStatus: sinon.stub(),
        setHeader: sinon.stub(),
      }
      ctx.getContentDir = sinon.stub().returns('/output/project-user')
      vi.doMock('../../../app/js/OutputFileArchiveManager', () => ({
        default: { getContentDir: ctx.getContentDir },
      }))
      ctx.OutputController = (await import(MODULE_PATH)).default
    })

    it('serves files inside the selected build directory', ctx => {
      ctx.OutputController.serveOutputFile({ params: ctx.params }, ctx.res)
      sinon.assert.calledWithExactly(
        ctx.getContentDir,
        ctx.params.project_id,
        ctx.params.user_id
      )
      sinon.assert.calledWithExactly(ctx.res.sendFile, 'output.pdf', {
        root: '/output/project-user/generated-files/abcd-1234',
        dotfiles: 'deny',
      })
      sinon.assert.calledWith(
        ctx.res.setHeader,
        'X-Content-Type-Options',
        'nosniff'
      )
      sinon.assert.calledWith(
        ctx.res.setHeader,
        'Content-Security-Policy',
        "default-src 'none'; sandbox"
      )
    })

    it('rejects invalid identifiers, absolute paths and traversal', ctx => {
      for (const invalid of [
        { project_id: '..' },
        { user_id: '../user' },
        { build_id: '../output' },
        { 0: '/private' },
        { 0: 'dir/../../other.pdf' },
      ]) {
        ctx.res.sendStatus.resetHistory()
        const params = { ...ctx.params, ...invalid }
        ctx.OutputController.serveOutputFile({ params }, ctx.res)
        sinon.assert.calledWithExactly(ctx.res.sendStatus, 400)
      }
      sinon.assert.notCalled(ctx.res.sendFile)
    })
  })

  describe('createOutputZip', () => {
    beforeEach(async ctx => {
      ctx.archive = {}

      ctx.pipeline = sinon.stub().resolves()

      ctx.archiveFilesForBuild = sinon.stub().resolves(ctx.archive)

      vi.doMock('../../../app/js/OutputFileArchiveManager', () => ({
        default: {
          archiveFilesForBuild: ctx.archiveFilesForBuild,
        },
      }))

      vi.doMock('node:stream/promises', () => ({
        pipeline: ctx.pipeline,
      }))

      ctx.OutputController = (await import(MODULE_PATH)).default
    })

    describe('when OutputFileArchiveManager creates an archive', () => {
      beforeEach(async ctx => {
        await new Promise((resolve, reject) => {
          ctx.res = {
            attachment: sinon.stub(),
            setHeader: sinon.stub(),
          }
          ctx.req = {
            params: {
              project_id: 'project-id-123',
              user_id: '012345678901234567890123',
              build_id: '1234-5678',
            },
            query: {
              files: ['output.tex'],
            },
          }
          ctx.pipeline.callsFake(() => {
            resolve()
            return Promise.resolve()
          })
          ctx.OutputController.createOutputZip(ctx.req, ctx.res)
        })
      })

      it('creates a pipeline from the archive to the response', ctx => {
        sinon.assert.calledWith(ctx.pipeline, ctx.archive, ctx.res)
      })

      it('calls the express convenience method to set attachment headers', ctx => {
        sinon.assert.calledWith(ctx.res.attachment, 'output.zip')
      })

      it('sets the X-Content-Type-Options header to nosniff', ctx => {
        sinon.assert.calledWith(
          ctx.res.setHeader,
          'X-Content-Type-Options',
          'nosniff'
        )
      })
    })

    describe('when OutputFileArchiveManager throws an error', () => {
      let error

      beforeEach(async ctx => {
        await new Promise((resolve, reject) => {
          error = new Error('error message')

          ctx.archiveFilesForBuild.rejects(error)

          ctx.res = {
            status: sinon.stub().returnsThis(),
            send: sinon.stub(),
          }
          ctx.req = {
            params: {
              project_id: 'project-id-123',
              user_id: '012345678901234567890123',
              build_id: '1234-5678',
            },
            query: {
              files: ['output.tex'],
            },
          }
          ctx.OutputController.createOutputZip(
            ctx.req,
            ctx.res,
            (ctx.next = sinon.stub().callsFake(() => {
              resolve()
            }))
          )
        })
      })

      it('calls next with the error', ctx => {
        sinon.assert.calledWith(ctx.next, error)
      })
    })
  })
})
