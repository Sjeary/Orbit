"""Build a per-user installer from the independently checked Windows ZIP."""
import argparse
import os
import struct
import math
import shutil
import json
from pathlib import Path
import re
import subprocess
import tempfile
import zipfile

from portable import ROOT, HERE, bundle_name, sha, sha_file, snapshot, require
from verify import verify_zip


def make_icon(path):
    # Render the existing 40-unit Orbit mark from index.html as a Windows BGRA icon.
    size = 64
    blue, white, mint = (222, 88, 48), (255, 255, 255), (225, 250, 137)
    def pixel(x, y):
        if math.hypot(max(abs(x)-8, 0), max(abs(y)-8, 0)) > 12:
            return None
        dot = math.hypot(x-9, y+8)
        if dot < 4.5:
            return mint if dot < 3.1 else blue
        u, v = .788*x - .616*y, .616*x + .788*y
        ring = math.hypot(u/17, v/5.6)
        if abs(math.hypot(x, y) - 10.3) < 1.3 or abs(ring-1) < .75*math.hypot(u/289, v/31.36):
            return white
        return blue
    bitmap = bytearray()
    for row in reversed(range(size)):
        for col in range(size):
            samples = [pixel((col+(i+.5)/4)*40/size-20, (row+(j+.5)/4)*40/size-20)
                       for i in range(4) for j in range(4)]
            visible = [p for p in samples if p]
            bitmap.extend([round(sum(v)/len(v)) for v in zip(*visible)] if visible else [0,0,0])
            bitmap.append(round(255*len(visible)/16))
    bitmap.extend(bytes(size*size//8))
    header = struct.pack('<IIIHHIIIIII', 40, size, size*2, 1, 32, 0, len(bitmap), 0, 0, 0, 0)
    path.write_bytes(struct.pack('<HHHBBBBHHII', 0, 1, 1, size, size, 0, 0, 1, 32, len(header)+len(bitmap), 22)
                     + header + bitmap)


def record_setup(bundle, setup):
    # Keep the original build hashes, including any Mac ZIPs in a local all-target build.
    sums = bundle.parent / 'SHA256SUMS.txt'
    rows = sums.read_text(encoding='ascii').splitlines()
    require([row for row in rows if row.endswith('  ' + bundle.name)] ==
            [f'{sha_file(bundle)}  {bundle.name}'], 'Windows ZIP checksum mismatch')
    digest = sha_file(setup)
    rows = [row for row in rows if not row.endswith('  ' + setup.name)]
    rows.append(f'{digest}  {setup.name}')
    sums.write_bytes(('\n'.join(rows) + '\n').encode('ascii'))
    return digest


def build():
    parser = argparse.ArgumentParser()
    parser.add_argument('--certificate', help='Windows code signing certificate SHA-1 thumbprint')
    args = parser.parse_args()
    version, files = snapshot()
    name = bundle_name(version, 'windows-x64')
    dist = ROOT / 'dist'
    bundle = dist / (name + '.zip')
    verify_zip(bundle, version, 'windows-x64', files)
    csc = Path(os.environ['SystemRoot']) / 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    with tempfile.TemporaryDirectory(prefix='Orbit-Build-') as temp:
        folder = Path(temp)
        make_icon(folder / 'Orbit.ico')
        with zipfile.ZipFile(bundle) as z:
            hashes = {n[len(name)+1:]: sha(z.read(n)).upper() for n in z.namelist()}
        generated = folder / 'Release.cs'
        generated.write_text('using System.Collections.Generic; static class Release {\n'
            + 'public const string Version = "' + version + '";\n'
            + 'public static readonly Dictionary<string,string> Files = new Dictionary<string,string> {\n'
            + ''.join('{"' + k + '","' + v + '"},\n' for k,v in hashes.items()) + '};}\n', encoding='ascii')

        def compile_exe(source, output, *resources):
            subprocess.run([str(csc), '/nologo', '/codepage:65001', '/target:winexe', '/platform:x64', '/optimize+',
                '/reference:System.Windows.Forms.dll,System.Drawing.dll,System.IO.Compression.dll,Microsoft.CSharp.dll',
                '/win32icon:' + str(folder / 'Orbit.ico'), '/out:' + str(output), *resources, str(generated), str(HERE / source)], check=True)
            if args.certificate:
                require(re.fullmatch('[a-fA-F0-9]{40}', args.certificate), 'Invalid thumbprint')
                ps = Path(os.environ['SystemRoot']) / 'System32/WindowsPowerShell/v1.0/powershell.exe'
                subprocess.run([str(ps), '-NoProfile', '-NonInteractive', '-Command', r'''
                    $ErrorActionPreference='Stop'
                    $cert=Get-Item -LiteralPath ('Cert:\CurrentUser\My\'+$env:ORBIT_CERT)
                    $signed=Set-AuthenticodeSignature -FilePath $env:ORBIT_EXE -Certificate $cert -HashAlgorithm SHA256
                    $actual=Get-AuthenticodeSignature -LiteralPath $env:ORBIT_EXE
                    if ($actual.Status -ne 'Valid' -or $actual.SignerCertificate.Thumbprint -ne $env:ORBIT_CERT) {exit 1}
                '''], check=True, env=dict(os.environ, ORBIT_CERT=args.certificate, ORBIT_EXE=str(output)))

        launcher = folder / 'Orbit.exe'
        compile_exe('Desktop.cs', launcher)
        with generated.open('a', encoding='ascii') as out:
            out.write('static class Payload { public const string Prefix="' + name + '/", Zip="'
                      + sha_file(bundle).upper() + '", Launcher="' + sha_file(launcher).upper() + '"; }')
        setup = dist / (name + '-Setup.exe')
        compile_exe('Setup.cs', folder / setup.name, '/resource:' + str(bundle) + ',bundle',
                    '/resource:' + str(launcher) + ',launcher')
        with tempfile.TemporaryDirectory(prefix='Orbit-QA-') as qa:
            root = Path(qa)
            (root / 'previous').mkdir()
            (root / 'previous/version').write_text('previous')
            install = [str(folder / setup.name), '--test-install', qa]
            subprocess.run(install, check=True, timeout=60)
            require(subprocess.run(install, timeout=30).returncode == 1, 'Must not overwrite installed version')
            require((root / 'previous/version').read_text() == 'previous', 'Previous version overwritten')
            require((root / 'Menu' / ('Orbit ' + version + '.lnk')).is_file(), 'Missing shortcut')
            target = root / version
            require(sha_file(target / 'Orbit.exe') == sha_file(launcher), 'Installed launcher hash mismatch')
            for file, expected in hashes.items():
                require(sha_file(target / file).upper() == expected, 'Installed hash mismatch')
            env = dict(os.environ, ORBIT_HOME=str(root / '资料 测试'))
            smoke = [str(target / 'Orbit.exe'), '--smoke']
            subprocess.run(smoke, check=True, timeout=45, env=env)
            home = Path(env['ORBIT_HOME'])
            original = dict(v=1, rev=1, profiles=[], routes=[])
            (home / 'orbit.json.prev').write_text(json.dumps(original))
            (home / 'orbit.json').write_text('{broken')
            require(subprocess.run(smoke, env=env, timeout=30).returncode != 0, 'Silent recovery')
            require((home / 'orbit.json').read_text() == '{broken', 'Changed damaged file')
            subprocess.run(smoke + ['--restore-previous'], check=True, env=env, timeout=45)
            require(json.loads((home / 'orbit.json').read_text()) == original, 'Config recovery failed')
            require(any(home.glob('orbit.json.damaged-*')), 'Damaged config not preserved')
            with (target / 'app/ui.js').open('ab') as js:
                js.write(b'// modified')
            require(subprocess.run(smoke, env=env, timeout=30).returncode == 3, 'Modified app not blocked')
            print('PASS staged install, side-by-side, duplicate refusal, shortcut, tray, IPC, shutdown, confirmed recovery, tamper refusal')
        shutil.copyfile(folder / setup.name, setup)
        require(sha_file(setup) == sha_file(folder / setup.name), 'Installer changed during copy')
        digest = record_setup(bundle, setup)
        print('Signed' if args.certificate else 'Unsigned', setup.name, digest)


if __name__ == '__main__':
    build()
