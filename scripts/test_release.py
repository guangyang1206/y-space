"""只使用临时仓库、临时站点及 mock 网络；不接触生产。"""

import argparse
import contextlib
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest import mock
import urllib.error

import release
import release_remote as remote


SOURCE = release.ROOT
ORIGINAL_SITE_OWNERS = remote.trusted_site_owners
COMMIT = 'a' * 40
RELEASE_ID = '20261214T120000Z-' + COMMIT[:12] + '-0123456789abcdef'


def fixture_package():
    stream = io.BytesIO()
    entries = []
    with tarfile.open(fileobj=stream, mode='w', format=tarfile.USTAR_FORMAT) as archive:
        for name in remote.PUBLIC_FILES:
            data = ('新站点：' + name).encode()
            member = tarfile.TarInfo(name)
            member.size = len(data)
            member.mode = 0o644
            archive.addfile(member, io.BytesIO(data))
            entries.append({'path': name, 'size': len(data), 'sha256': remote.sha256(data)})
    data = stream.getvalue()
    manifest = remote.json_bytes({'schema': 1, 'commit': COMMIT, 'files': entries,
                                  'archive_sha256': remote.sha256(data)})
    return data, manifest


def fake_exchange(left, right):
    temporary = left.parent / (left.name + '.test-exchange')
    left.rename(temporary)
    right.rename(left)
    temporary.rename(right)


class RepositoryTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix='yspace-release-repository-')
        self.addCleanup(self.temporary.cleanup)
        self.base = Path(self.temporary.name).resolve()
        self.root = self.base / 'repository'
        self.root.mkdir()
        self.run_git('init', '-b', 'master')
        for name in remote.PUBLIC_FILES:
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text('提交内容：' + name)
        for name in ('deploy.sh', 'deploy-mac.sh', 'scripts/release.py',
                     'scripts/release_remote.py', 'scripts/test_release.py'):
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(SOURCE / name, path)
        (self.root / '.gitignore').write_text('node_modules/\n.build/\n.env\n')
        (self.root / 'package.json').write_text('{}\n')
        (self.root / 'README.md').write_text('开发文件\n')
        self.commit = self.save_commit()
        self.origin = self.base / 'origin.git'
        subprocess.run(['git', 'clone', '--bare', str(self.root), str(self.origin)],
                       check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        self.run_git('remote', 'add', 'origin', str(self.origin))
        patcher = mock.patch.object(release, 'ROOT', self.root)
        patcher.start()
        self.addCleanup(patcher.stop)

    def run_git(self, *args, input=None):
        environment = dict(os.environ, GIT_AUTHOR_NAME='隔离发布测试',
                           GIT_AUTHOR_EMAIL='release-test@example.invalid',
                           GIT_COMMITTER_NAME='隔离发布测试',
                           GIT_COMMITTER_EMAIL='release-test@example.invalid',
                           GIT_CONFIG_NOSYSTEM='1', GIT_CONFIG_GLOBAL=os.devnull)
        return subprocess.run(['git', *args], cwd=self.root, env=environment, input=input,
                              check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE).stdout

    def save_commit(self):
        self.run_git('add', '--all')
        tree = self.run_git('write-tree').decode().strip()
        commit = self.run_git('commit-tree', tree, input=b'isolated release fixture\n').decode().strip()
        self.run_git('update-ref', 'refs/heads/master', commit)
        return commit

    def test_package_uses_committed_allowlist_and_is_reproducible(self):
        for name in ('.env', '.build/secret', 'node_modules/secret', 'untracked-secret.txt'):
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text('不可发布')
        (self.root / 'index.html').write_text('未提交的变更')
        first = release.build_package('HEAD')
        self.assertEqual(first, release.build_package(self.commit))
        manifest, content = remote.validate_package(*first, self.commit)
        self.assertEqual(set(content), set(remote.PUBLIC_FILES))
        self.assertEqual(len(content), 42)
        self.assertEqual(content['index.html'], '提交内容：index.html'.encode())
        self.assertIn('assets/vendor/three/LICENSE', content)
        self.assertNotIn('deploy.sh', content)
        self.assertNotIn('manifest.json', content)
        self.assertEqual(manifest['commit'], self.commit)

    def test_wrong_cwd_wrappers_and_default_are_safe(self):
        for wrapper in ('deploy.sh', 'deploy-mac.sh'):
            no_command = subprocess.run(['bash', str(self.root / wrapper)], cwd=self.base,
                                        stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            self.assertEqual(no_command.returncode, 0, no_command.stderr)
            output = self.base / (wrapper + '-package')
            result = subprocess.run(['bash', str(self.root / wrapper), 'package', '--commit', 'HEAD',
                                     '--output', str(output)], cwd=self.base,
                                    stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            self.assertEqual(result.returncode, 0, result.stderr)
            archive = (output / 'site.tar').read_bytes()
            manifest = (output / 'manifest.json').read_bytes()
            self.assertEqual(len(remote.validate_package(archive, manifest, self.commit)[1]), 42)

    def test_output_must_be_new_absolute_and_outside_repository(self):
        for output in ('relative-path', str(self.root), str(self.root / 'new-package')):
            with self.subTest(output=output), self.assertRaises(remote.ReleaseError):
                release.package(argparse.Namespace(output=output, commit='HEAD'))

    def test_missing_symlink_and_submodule_allowlist_files_fail(self):
        for mode, kind in (('120000', 'blob'), ('160000', 'commit')):
            entries = {'index.html': (mode, kind, self.commit)}
            with self.subTest(mode=mode), self.assertRaises(remote.ReleaseError):
                release.read_blob(entries, 'index.html')
        with self.assertRaises(remote.ReleaseError):
            release.read_blob({}, 'index.html')
        (self.root / 'index.html').rename(self.root / 'not-published.html')
        missing = self.save_commit()
        with self.assertRaises(remote.ReleaseError):
            release.build_package(missing)
        (self.root / 'index.html').symlink_to('README.md')
        symlink_commit = self.save_commit()
        with self.assertRaises(remote.ReleaseError):
            release.build_package(symlink_commit)

    def test_dirty_worktree_fails(self):
        (self.root / 'index.html').write_text('未提交')
        with self.assertRaisesRegex(remote.ReleaseError, '不干净'):
            release.check_worktree(self.commit)

    def test_wrong_branch_and_head_fail(self):
        self.run_git('symbolic-ref', 'HEAD', 'refs/heads/feature')
        self.run_git('update-ref', 'HEAD', self.commit)
        with self.assertRaisesRegex(remote.ReleaseError, 'master'):
            release.check_worktree(self.commit)
        self.run_git('symbolic-ref', 'HEAD', 'refs/heads/master')
        with self.assertRaisesRegex(remote.ReleaseError, 'HEAD'):
            release.check_worktree(COMMIT)

    def test_unmerged_commit_fails_after_fetch(self):
        (self.root / 'index.html').write_text('尚未合并')
        unmerged = self.save_commit()
        with self.assertRaisesRegex(remote.ReleaseError, 'origin/master'):
            release.check_origin(unmerged)

    def test_missing_dependencies_never_transfer(self):
        args = argparse.Namespace(commit=self.commit, confirm_production=True,
                                  ssh_key='/no-key-content-read')
        with mock.patch.object(release, 'check_origin'), mock.patch.object(release.shutil, 'which', return_value='/mock/tool'), \
                mock.patch.object(release, 'remote_input') as transfer:
            with self.assertRaisesRegex(remote.ReleaseError, 'node_modules'):
                release.deploy(args)
            transfer.assert_not_called()

    def test_lint_failure_never_transfer(self):
        (self.root / 'node_modules').mkdir()
        args = argparse.Namespace(commit=self.commit, confirm_production=True,
                                  ssh_key='/no-key-content-read')
        real_command = release.command
        commands = []

        def execute(arguments, **kwargs):
            commands.append(arguments)
            if arguments[:3] == ['npm', 'run', 'lint']:
                raise subprocess.CalledProcessError(1, arguments)
            if arguments[0] == 'npm':
                return subprocess.CompletedProcess(arguments, 0)
            return real_command(arguments, **kwargs)

        with mock.patch.object(release, 'check_origin'), \
                mock.patch.object(release.shutil, 'which', return_value='/mock/tool'), \
                mock.patch.object(release, 'command', side_effect=execute), \
                mock.patch.object(release, 'remote_input') as transfer:
            with self.assertRaises(subprocess.CalledProcessError):
                release.deploy(args)
            transfer.assert_not_called()
            self.assertFalse(any(args[0] == 'ssh' for args in commands))

    def test_incomplete_dependencies_refresh_or_release_test_failure_never_transfer(self):
        (self.root / 'node_modules').mkdir()
        args = argparse.Namespace(commit=self.commit, confirm_production=True,
                                  ssh_key='/no-key-content-read')
        real_command = release.command
        gates = (['npm', 'ls', '--depth=0'], ['npm', 'run', 'check:refresh'], ['npm', 'run', 'test:i18n'],
                 [sys.executable, '-B', '-m', 'unittest', 'discover', '-s', 'scripts', '-p', 'test_release.py'])
        for failing in gates:
            def execute(arguments, **kwargs):
                if arguments == failing:
                    raise subprocess.CalledProcessError(1, arguments)
                if arguments[0] == 'git':
                    return real_command(arguments, **kwargs)
                return subprocess.CompletedProcess(arguments, 0)

            with self.subTest(gate=failing), mock.patch.object(release, 'check_origin'), \
                    mock.patch.object(release.shutil, 'which', return_value='/mock/tool'), \
                    mock.patch.object(release, 'command', side_effect=execute), \
                    mock.patch.object(release, 'remote_input') as transfer:
                with self.assertRaises(subprocess.CalledProcessError):
                    release.deploy(args)
                transfer.assert_not_called()

    def test_skip_lint_and_missing_confirmation_fail(self):
        with mock.patch.dict(os.environ, {'SKIP_LINT': '1'}):
            with self.assertRaisesRegex(remote.ReleaseError, 'SKIP_LINT'):
                release.preflight(self.commit)
        args = argparse.Namespace(commit=self.commit, confirm_production=False, ssh_key='/unused')
        with self.assertRaisesRegex(remote.ReleaseError, 'confirm-production'):
            release.deploy(args)

    def test_successful_local_gates_and_ssh_options(self):
        (self.root / 'node_modules').mkdir()
        args = argparse.Namespace(commit=self.commit, confirm_production=True,
                                  ssh_key='/test key;not-shell')
        real_command = release.command
        commands = []

        def execute(arguments, **kwargs):
            commands.append((arguments, kwargs))
            if arguments[0] == 'git':
                return real_command(arguments, **kwargs)
            return subprocess.CompletedProcess(arguments, 0)

        with mock.patch.object(release.shutil, 'which', return_value='/mock/tool'), \
                mock.patch.object(release, 'command', side_effect=execute):
            release.deploy(args)
        ssh, kwargs = next(item for item in commands if item[0][0] == 'ssh')
        self.assertIn('StrictHostKeyChecking=yes', ssh)
        self.assertIn('BatchMode=yes', ssh)
        self.assertIn('ConnectTimeout=10', ssh)
        self.assertIn('/test key;not-shell', ssh)
        self.assertEqual(ssh[-2], 'ubuntu@139.199.72.245')
        self.assertEqual(ssh[-1], 'sudo -n python3 -B -')
        committed_helper = self.run_git('show', self.commit + ':scripts/release_remote.py')
        self.assertTrue(kwargs['input'].startswith(committed_helper))
        self.assertIn(['npm', 'run', 'check:refresh'], [item[0] for item in commands])
        self.assertIn(['npm', 'run', 'test:i18n'], [item[0] for item in commands])
        self.assertIn([sys.executable, '-B', '-m', 'unittest', 'discover', '-s', 'scripts', '-p', 'test_release.py'],
                      [item[0] for item in commands])


class ArchiveTests(unittest.TestCase):
    def setUp(self):
        self.archive, self.manifest = fixture_package()

    def changed_archive(self, mutate):
        buffer = io.BytesIO()
        with tarfile.open(fileobj=io.BytesIO(self.archive), mode='r:') as original, \
                tarfile.open(fileobj=buffer, mode='w', format=tarfile.USTAR_FORMAT) as output:
            for number, member in enumerate(original):
                data = original.extractfile(member).read()
                mutate(output, member, data, number)
        data = buffer.getvalue()
        manifest = json.loads(self.manifest)
        manifest['archive_sha256'] = remote.sha256(data)
        return data, remote.json_bytes(manifest)

    def test_bad_archive_hash_and_file_hash_fail(self):
        with self.assertRaises(remote.ReleaseError):
            remote.validate_package(self.archive + b'x', self.manifest, COMMIT)
        manifest = json.loads(self.manifest)
        manifest['files'][0]['sha256'] = '0' * 64
        with self.assertRaises(remote.ReleaseError):
            remote.validate_package(self.archive, remote.json_bytes(manifest), COMMIT)

    def test_traversal_duplicate_symlink_and_wrong_size_fail(self):
        for kind in ('traversal', 'duplicate', 'symlink', 'size'):
            def mutate(output, member, data, number):
                if number == 0:
                    if kind == 'traversal':
                        member.name = '../outside'
                    elif kind == 'symlink':
                        member.type = tarfile.SYMTYPE
                        member.linkname = '/etc/passwd'
                        member.size = 0
                    elif kind == 'size':
                        data += b'!'
                        member.size += 1
                output.addfile(member, io.BytesIO(data))
                if number == 0 and kind == 'duplicate':
                    output.addfile(member, io.BytesIO(data))
            data, manifest = self.changed_archive(mutate)
            with self.subTest(kind=kind), self.assertRaises(remote.ReleaseError):
                remote.validate_package(data, manifest, COMMIT)

    def test_manifest_duplicate_paths_and_git_paths_fail(self):
        manifest = json.loads(self.manifest)
        manifest['files'][1] = manifest['files'][0]
        with self.assertRaises(remote.ReleaseError):
            remote.validate_package(self.archive, remote.json_bytes(manifest), COMMIT)
        for path in ('/absolute', '../escape', '.git/config', 'a/../b', 'a//b'):
            with self.subTest(path=path), self.assertRaises(remote.ReleaseError):
                remote.safe_name(path)


class TransactionTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix='yspace-release-remote-')
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name).resolve()
        self.site = self.root / 'www' / 'my-space'
        self.site.mkdir(parents=True)
        (self.site / 'index.html').write_bytes(b'old site')
        (self.site / 'old-only.txt').write_bytes(b'old extra file')
        self.backups = self.root / 'backups' / 'yspace-releases'
        self.backups.parent.mkdir()
        self.archive, self.manifest = fixture_package()
        self.release_id = RELEASE_ID
        self.before = remote.inventory(self.site)
        self.stack = contextlib.ExitStack()
        self.addCleanup(self.stack.close)
        self.stack.enter_context(mock.patch.object(remote, 'SITE', self.site))
        self.stack.enter_context(mock.patch.object(remote, 'BACKUPS', self.backups))
        self.stack.enter_context(mock.patch.object(remote, 'trusted_site_owners', return_value={0, os.geteuid()}))
        self.swap = self.stack.enter_context(mock.patch.object(remote, 'exchange', side_effect=fake_exchange))
        self.nginx = self.stack.enter_context(mock.patch.object(remote.subprocess, 'run'))
        self.network = self.stack.enter_context(mock.patch.object(remote, 'check_http', return_value={'test': 'hash'}))
        previous_umask = os.umask(0o077)
        self.addCleanup(os.umask, previous_umask)

    def deploy(self):
        return remote.transaction(self.archive, self.manifest, self.release_id, COMMIT,
                                  remote.sha256(self.archive), remote.sha256(self.manifest))

    def receipt(self):
        return json.loads((self.backups / self.release_id / 'deployment-receipt.json').read_bytes())

    def assert_old_site(self):
        self.assertEqual(remote.inventory(self.site), self.before)

    def test_success_preserves_verified_backup_full_manifest_and_old_directory(self):
        receipt = self.deploy()
        self.assertEqual(receipt['state'], 'deployed')
        directory = self.backups / self.release_id
        self.assertEqual(directory.stat().st_mode & 0o777, 0o700)
        self.assertEqual((directory / 'deployment-receipt.json').stat().st_mode & 0o777, 0o600)
        self.assertEqual(remote.sha256((directory / 'previous-site.tar').read_bytes()),
                         receipt['previous_archive_sha256'])
        self.assertEqual(len(receipt['files']), 42)
        self.assertEqual(set(remote.inventory(self.site)['files']), set(remote.PUBLIC_FILES))
        self.assertEqual(remote.inventory(Path(receipt['retained_directory'])), self.before)
        self.assertNotIn('deployment-receipt.json', remote.inventory(self.site)['files'])
        self.assertEqual(self.swap.call_count, 2)
        self.nginx.assert_called_once_with(['nginx', '-t'], check=True)

    def test_nginx_failure_does_not_switch(self):
        self.nginx.side_effect = subprocess.CalledProcessError(1, ['nginx', '-t'])
        with self.assertRaises(remote.ReleaseError):
            self.deploy()
        self.swap.assert_not_called()
        self.assert_old_site()
        self.assertEqual(self.receipt()['state'], 'failed-before-switch')

    def test_origin_baseline_failure_does_not_switch(self):
        self.network.side_effect = remote.ReleaseError('源站旧状态不可验证，可能被重定向')
        with self.assertRaises(remote.ReleaseError):
            self.deploy()
        self.assertEqual(self.swap.call_count, 1)
        self.assert_old_site()
        self.assertEqual(self.receipt()['state'], 'failed-before-switch')

    def test_backup_failure_does_not_switch(self):
        with mock.patch.object(remote, 'backup_site', side_effect=OSError('备份不可读')):
            with self.assertRaises(remote.ReleaseError):
                self.deploy()
        self.assertEqual(self.swap.call_count, 1)
        self.assert_old_site()

    def test_unavailable_atomic_exchange_never_switches(self):
        self.swap.side_effect = remote.ReleaseError('缺少 renameat2')
        with self.assertRaises(remote.ReleaseError):
            self.deploy()
        self.assert_old_site()
        self.assertEqual(self.receipt()['state'], 'failed-before-switch')

    def test_http_failure_rolls_back_and_is_nonzero(self):
        for error in (urllib.error.HTTPError('http://mock.invalid', 503, '失败', {}, None),
                      remote.ReleaseError('HTTP 200 但仍为旧 body')):
            with self.subTest(error=str(error)):
                self.network.side_effect = [{'origin/index.html': 'old hash'}, error, {'origin/index.html': 'old hash'}]
                with self.assertRaisesRegex(remote.ReleaseError, 'rolled-back'):
                    self.deploy()
                self.assert_old_site()
                self.assertEqual(self.receipt()['state'], 'rolled-back')
                # 为第二个独立事务使用新的目录，不删除已有备份。
                self.release_id = self.release_id[:-1] + ('0' if self.release_id[-1] != '0' else '1')

    def test_rollback_verification_failure_is_explicit(self):
        self.network.side_effect = [{'origin/index.html': 'old hash'}, remote.ReleaseError('新站点失败'),
                                    remote.ReleaseError('旧站点检查失败')]
        with self.assertRaisesRegex(remote.ReleaseError, 'rollback-verification-failed'):
            self.deploy()
        self.assert_old_site()
        self.assertIn('rollback_error', self.receipt())

    def test_symlink_site_is_rejected_before_switch(self):
        moved = self.site.with_name('real-site')
        self.site.rename(moved)
        self.site.symlink_to(moved, target_is_directory=True)
        with self.assertRaises(remote.ReleaseError):
            self.deploy()
        self.swap.assert_not_called()

    def test_concurrent_lock_rejected(self):
        self.backups.mkdir(mode=0o700)
        with remote.deployment_lock(self.backups):
            with self.assertRaisesRegex(remote.ReleaseError, '并发'):
                self.deploy()
        self.swap.assert_not_called()
        self.assert_old_site()

    def test_backup_symlink_rejected(self):
        (self.site / 'link').symlink_to('/not-read')
        with self.assertRaises(remote.ReleaseError):
            self.deploy()
        self.swap.assert_not_called()

    def test_untrusted_owner_rejected_before_remote_commands(self):
        with mock.patch.object(remote, 'trusted_site_owners', return_value=set()):
            with self.assertRaisesRegex(remote.ReleaseError, 'root/ubuntu'):
                self.deploy()
        self.swap.assert_not_called()
        self.nginx.assert_not_called()
        self.assert_old_site()

    def test_writable_site_directory_and_files_rejected(self):
        child = self.site / 'nested'
        child.mkdir()
        for path, mode in ((self.site, 0o777), (child, 0o775), (self.site / 'index.html', 0o666)):
            original = path.stat().st_mode & 0o777
            try:
                path.chmod(mode)
                with self.subTest(path=str(path)), self.assertRaisesRegex(remote.ReleaseError, 'root/ubuntu'):
                    self.deploy()
            finally:
                path.chmod(original)
        self.swap.assert_not_called()
        self.nginx.assert_not_called()

    def test_site_owner_is_fixed_deployment_account(self):
        with mock.patch.object(remote.pwd, 'getpwnam', return_value=argparse.Namespace(pw_uid=1234)) as lookup:
            # Call the actual function rather than the per-test fixture patch.
            allowed = ORIGINAL_SITE_OWNERS()
        lookup.assert_called_once_with('ubuntu')
        self.assertEqual(allowed, {0, 1234})


class HTTPTests(unittest.TestCase):
    def test_exact_origin_tls_redirect_uses_local_tls_handler(self):
        opener = mock.Mock()
        opener.open.side_effect = urllib.error.HTTPError(
            'http://127.0.0.1/index.html', 301, 'HTTPS',
            {'Location': 'https://yeranyang.com/index.html'}, None)
        secure = mock.Mock()
        request = remote.urllib.request.Request('http://127.0.0.1/index.html')
        with mock.patch.object(remote.urllib.request, 'build_opener', return_value=secure) as build:
            response = remote.open_checked(opener, request, 'origin')
        self.assertIs(response, secure.open.return_value)
        self.assertTrue(any(isinstance(arg, remote.OriginTLSHandler) for arg in build.call_args.args))
        self.assertEqual(secure.open.call_args.args[0].full_url, 'https://yeranyang.com/index.html')

    def test_external_redirects_and_public_redirects_rejected(self):
        for label, location in (('origin', 'https://example.invalid/index.html'),
                                ('origin', 'https://yeranyang.com/other'),
                                ('public', 'https://yeranyang.com/index.html')):
            opener = mock.Mock()
            opener.open.side_effect = urllib.error.HTTPError(
                'http://127.0.0.1/index.html', 301, 'redirect', {'Location': location}, None)
            with self.subTest(label=label, location=location), self.assertRaises(urllib.error.HTTPError), \
                    mock.patch.object(remote.urllib.request, 'build_opener') as build:
                remote.open_checked(opener, remote.urllib.request.Request('http://127.0.0.1/index.html'), label)
            build.assert_not_called()

    def test_origin_tls_connects_loopback_and_verifies_domain(self):
        connection = remote.OriginTLSConnection(remote.HOST, timeout=15)
        with mock.patch.object(remote.socket, 'create_connection') as connect, \
                mock.patch.object(remote.ssl, 'create_default_context') as context:
            connection.connect()
        connect.assert_called_once_with(('127.0.0.1', 443), 15)
        context.return_value.wrap_socket.assert_called_once_with(connect.return_value, server_hostname=remote.HOST)
        connection = remote.OriginTLSConnection('example.invalid', timeout=15)
        with self.assertRaises(remote.ReleaseError):
            connection.connect()

    def test_503_and_200_stale_body_rejected_without_real_network(self):
        files = {'index.html': {'size': 3, 'sha256': remote.sha256(b'new')}}
        for status, body in ((503, b'new'), (200, b'old')):
            response = mock.MagicMock()
            response.__enter__.return_value = response
            response.status = status
            response.read.return_value = body
            opener = mock.Mock()
            opener.open.return_value = response
            with self.subTest(status=status), mock.patch.object(remote.urllib.request, 'build_opener', return_value=opener):
                with self.assertRaises(remote.ReleaseError):
                    remote.check_http(files)

    def test_http_checks_origin_and_public_hash_without_cache_bust(self):
        files = {'index.html': {'size': 3, 'sha256': remote.sha256(b'new')}}
        response = mock.MagicMock()
        response.__enter__.return_value = response
        response.status = 200
        response.read.return_value = b'new'
        opener = mock.Mock()
        opener.open.return_value = response
        with mock.patch.object(remote.urllib.request, 'build_opener', return_value=opener):
            checked = remote.check_http(files)
        self.assertEqual(len(checked), 2)
        requests = [call.args[0] for call in opener.open.call_args_list]
        self.assertEqual(requests[0].full_url, 'http://127.0.0.1/index.html')
        self.assertEqual(requests[0].get_header('Host'), 'yeranyang.com')
        self.assertEqual(requests[1].full_url, 'https://yeranyang.com/index.html')
        self.assertFalse(any('?' in request.full_url for request in requests))

    @unittest.skipUnless(sys.platform.startswith('linux'), '仅 Linux 执行真实 renameat2 探测')
    def test_real_linux_renameat2(self):
        with tempfile.TemporaryDirectory(prefix='yspace-exchange-') as temporary:
            root = Path(temporary)
            left, right = root / 'left', root / 'right'
            left.mkdir()
            right.mkdir()
            (left / 'marker').write_text('left')
            (right / 'marker').write_text('right')
            remote.exchange(left, right)
            self.assertEqual((left / 'marker').read_text(), 'right')
            self.assertEqual((right / 'marker').read_text(), 'left')


if __name__ == '__main__':
    unittest.main()
