"""Offline packaging tests. Synthetic files never run an installer or a target binary."""
from pathlib import Path
import struct
import tempfile
import unittest
from unittest.mock import patch

from candidate import SUMS, WINDOWS, assemble, check_files, main
from portable import TARGETS, binary, bundle_name, extras, metadata, sha, sha_file
from build import write_zip
from windows import record_setup


def pe_header():
    data = bytearray(128)
    data[:2] = b'MZ'
    struct.pack_into('<I', data, 0x3C, 64)
    data[64:70] = b'PE\0\0\x64\x86'
    struct.pack_into('<H', data, 88, 0x20B)
    return bytes(data)


class CandidateTests(unittest.TestCase):
    version = '1.2.3-rc.4'
    source = {'app/package.json': b'{"version":"1.2.3-rc.4"}'}

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.incoming = Path(temp.name) / 'incoming'
        self.output = Path(temp.name) / 'dist'
        for target, lock in TARGETS.items():
            folder = self.incoming / ('candidate-' + target)
            folder.mkdir(parents=True)
            name = bundle_name(self.version, target)
            bundle = folder / (name + '.zip')
            cpu = 0x0100000C if target == 'macos-arm64' else 0x01000007
            node = pe_header() if target == WINDOWS else struct.pack('<IIII', 0xFEEDFACF, cpu, 0, 2)
            license_text = b'Copyright Node.js contributors (test fixture)'
            self.enterContext(patch.dict(lock, binary=sha(node), license=sha(license_text)))
            files = self.source | extras(target, self.version) | {
                binary(target): node, 'runtime/LICENSE.txt': license_text}
            files['manifest.json'] = metadata(self.version, target, {k: sha(v) for k, v in files.items()})
            write_zip(bundle, self.version, target, files)
            sums = folder / SUMS
            sums.write_bytes(f'{sha_file(bundle)}  {bundle.name}\n'.encode())
            if target == WINDOWS:
                self.bundle, self.sums = bundle, sums
                self.setup = folder / (name + '-Setup.exe')
                self.setup.write_bytes(pe_header() + bundle.read_bytes())
                record_setup(bundle, self.setup)

    def reject(self, message):
        with self.assertRaisesRegex(ValueError, message):
            assemble(self.incoming, self.output, self.version, self.source)
        self.assertFalse(self.output.exists())

    def test_round_trip_and_rebuilt_installer(self):
        self.setup.write_bytes(self.setup.read_bytes() + b'new bytes')
        record_setup(self.bundle, self.setup)
        assemble(self.incoming, self.output, self.version, self.source)
        names, rows = check_files(self.output, TARGETS, self.version, self.source)
        self.assertEqual(len(names), 4)
        self.assertEqual(len(rows), 4)
        self.assertEqual((self.output / self.setup.name).read_bytes(), self.setup.read_bytes())
        with self.assertRaisesRegex(ValueError, 'fresh output'):
            assemble(self.incoming, self.output, self.version, self.source)

    def test_tag_must_match_manifest_version(self):
        for tag in ['v1.2.3-rc.1', '1.2.3-rc.4', 'v1.2.3']:
            with self.subTest(tag=tag), patch('sys.argv', ['candidate.py', '--tag', tag]), \
                    patch('candidate.snapshot', return_value=(self.version, self.source)):
                with self.assertRaisesRegex(ValueError, 'Expected tag'):
                    main()

    def test_missing_setup(self):
        self.setup.unlink()
        self.reject('candidate files')

    def test_unexpected_launcher(self):
        (self.setup.parent / 'Orbit-Desktop.exe').touch()
        self.reject('candidate files')

    def test_wrong_version(self):
        self.setup.rename(self.setup.with_name('Orbit-old-windows-x64-Setup.exe'))
        self.reject('candidate files')

    def test_missing_target(self):
        (self.incoming / 'candidate-macos-x64').rename(self.incoming / 'other')
        self.reject('native target')

    def test_invalid_manifest_rows(self):
        rows = self.sums.read_bytes().splitlines(keepends=True)
        for extra in [b'', rows[1] * 2, rows[1] + b'0' * 64 + b'  ../other\n']:
            with self.subTest(extra=extra):
                self.sums.write_bytes(rows[0] + extra)
                self.reject('checksums')

    def test_tampered_setup(self):
        self.setup.write_bytes(self.setup.read_bytes() + b'changed')
        self.reject('checksums')

    def test_tampered_zip_cannot_be_rehashed_by_installer(self):
        self.bundle.write_bytes(b'changed')
        with self.assertRaisesRegex(ValueError, 'ZIP checksum'):
            record_setup(self.bundle, self.setup)
        self.reject('checksums')

    def test_another_payload_even_with_current_hashes(self):
        self.setup.write_bytes(pe_header() + b'another ZIP')
        record_setup(self.bundle, self.setup)
        self.reject('does not contain')

    def test_non_executable_with_current_hash(self):
        self.setup.write_bytes(self.bundle.read_bytes())
        record_setup(self.bundle, self.setup)
        self.reject('DOS header')

    def test_checkout_changed(self):
        self.source = self.source | {'app/server.mjs': b'changed'}
        self.reject('unexpected content')


if __name__ == '__main__':
    unittest.main()
