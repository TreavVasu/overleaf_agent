# overleaf/clsi

A web api for compiling LaTeX documents in the cloud

The Common LaTeX Service Interface (CLSI) provides a RESTful interface to traditional LaTeX tools (or, more generally, any command line tool for composing marked-up documents into a display format such as PDF or HTML). The CLSI listens on the following ports by default:

- TCP/3013 - the RESTful interface
- TCP/3048 - reports load information
- TCP/3049 - HTTP interface to control the CLSI service

See `config/settings.defaults.cjs` for the service settings.

## Running locally

Use the [local setup](../../README.md#running-locally) from the repository root. The launcher supplies local TeX tools and separate compile, upload, cache and output folders. The compiler serves generated files directly for this setup. The editor reaches the compiler through the web service.

**Compile trusted projects only.** The local command runner executes LaTeX as the current OS user, without sandboxing or enforced compile timeouts. Keep the internal ports on loopback.

## API

The CLSI is based on a JSON API.

#### Example Request

(Note that valid JSON should not contain any comments like the example below).

    POST /project/<project-id>/compile

```json5
{
  compile: {
    options: {
      // Which compiler to use. Can be latex, pdflatex, xelatex or lualatex
      compiler: 'lualatex',
      // How many seconds to wait before killing the process. Default is 60.
      timeout: 40,
    },
    // The main file to run LaTeX on
    rootResourcePath: 'main.tex',
    // An array of files to include in the compilation. May have either the content
    // passed directly, or a URL where it can be downloaded.
    resources: [
      {
        path: 'main.tex',
        content: '\\documentclass{article}\n\\begin{document}\nHello World\n\\end{document}',
      },
      // ,{
      //     "path": "image.png",
      //     "url": "www.example.com/image.png",
      //     "modified": 123456789 // Unix time since epoch
      // }
    ],
  },
}
```

With `curl`, if you place the above JSON in a file called `data.json`, the request would look like this:

```shell
curl -X POST -H 'Content-Type: application/json' -d @data.json http://localhost:3013/project/<id>/compile
```

You can specify any project-id in the URL, and the files and LaTeX environment will be persisted between requests.
URLs will be downloaded and cached until provided with a more recent modified date.

#### Example Response

```json
{
  "compile": {
    "status": "success",
    "outputFiles": [
      {
        "type": "pdf",
        "url": "http://localhost:3013/project/<project-id>/output/output.pdf"
      },
      {
        "type": "log",
        "url": "http://localhost:3013/project/<project-id>/output/output.log"
      }
    ]
  }
}
```

## License

The code in this repository is released under the GNU AFFERO GENERAL PUBLIC LICENSE, version 3. A copy can be found in the `LICENSE` file.

Copyright (c) Overleaf, 2014-2021.
