"""Compile the small DOC reader for the same .NET Framework used by the add-in."""
import io
import os
import re
import subprocess
import tarfile
from pathlib import Path

REVISION = "7c996f8f6934139d4a4a698963baeb59fd8d60df"
PROJECT = "src/DocSharp.Binary/DocSharp.Binary.Doc"

def build(root, cache, dest):
    repo = cache/"docsharp-0.21.0"
    if not repo.exists():
        subprocess.run(["git", "clone", "--no-checkout", "--depth=1", "--filter=blob:none",
                        "--branch", "v0.21.0", "https://github.com/manfromarce/DocSharp.git", repo], check=True)
    if subprocess.check_output(["git", "-C", repo, "rev-parse", "HEAD"], text=True).strip() != REVISION:
        raise ValueError("Unexpected DocSharp revision")
    archive = subprocess.check_output(["git", "-C", repo, "archive", REVISION, PROJECT])
    work = cache/"doc-preview-build"
    files = []
    with tarfile.open(fileobj=io.BytesIO(archive)) as tar:
        for member in tar:
            if not member.isfile() or not member.name.endswith(".cs"):
                continue
            target = work/Path(member.name).relative_to(PROJECT)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(tar.extractfile(member).read())
            files.append(target)
    # A valid binary DOC can end in a table. Stop before looking up character
    # properties past the last cell or row. All of that cell's text has been emitted.
    mapping = work/"WordprocessingMLMapping/DocumentMapping.cs"
    code = mapping.read_text(encoding="utf-8-sig")
    for marker in ("cp = writeTableRow(cp, grid, nestingLevel);", "cellIndex++;"):
        if code.count(marker) != 2:
            raise ValueError("Verify the terminal-table fix against DocSharp")
        code = code.replace(marker, marker+"\n                    if (cp >= this._doc.Text.Count) break;")
    mapping.write_text(code, encoding="utf-8")
    sdks = subprocess.check_output(["dotnet","--list-sdks"], text=True).splitlines()
    compilers = [Path(base)/version/"Roslyn/bincore/csc.dll" for version, base in
                 (re.fullmatch(r"(\S+) \[(.+)\]", line).groups() for line in sdks)]
    compiler = next(p for p in reversed(compilers) if p.is_file())
    framework = Path(os.environ["WINDIR"])/"Microsoft.NET/Framework/v4.0.30319"
    refs = [framework/(name+".dll") for name in ("mscorlib","System","System.Core","System.Xml","System.Drawing","System.IO.Compression")]
    library = dest/"DocSharp.Binary.Doc.dll"
    common = dest/"DocSharp.Binary.Common.dll"
    args = ["/nostdlib+", "/target:library", "/langversion:latest", "/define:NETFRAMEWORK;NET462",
            "/nologo", "/optimize+", "/deterministic+", "/warn:0", f'/out:"{library}"',
            *[f'/reference:"{p}"' for p in refs+[common]], *[f'"{p}"' for p in files]]
    response = work/"compile.rsp"
    response.write_text("\n".join(args), encoding="utf-8-sig")
    subprocess.run(["dotnet", compiler, "@"+str(response)], check=True)
    subprocess.run([framework/"csc.exe", "/nologo", "/optimize+", "/platform:anycpu",
                    "/out:"+str(dest/"MailPilot.DocPreview.exe"), "/reference:"+str(common),
                    "/reference:"+str(library), root/"native/DocPreview.cs"], check=True)
