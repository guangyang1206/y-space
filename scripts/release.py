#!/usr/bin/env python3
"""提交对象白名单打包及显式生产发布；默认只显示帮助。"""

import argparse
import base64
import datetime
import io
import os
from pathlib import Path
import secrets
import shlex
import shutil
import subprocess
import sys
import tarfile

from release_remote import (MAX_ARCHIVE, MAX_FILE, PUBLIC_FILES, ReleaseError, SHA,
                            json_bytes, sha256, validate_package)

ROOT = Path(__file__).resolve().parent.parent
SERVER = 'ubuntu@139.199.72.245'


def command(args, **kwargs):
    return subprocess.run(args, cwd=ROOT, check=True, **kwargs)


def git(*args):
    return command(['git', *args], stdout=subprocess.PIPE).stdout


def resolve_commit(commit):
    return git('rev-parse', '--verify', '--end-of-options', commit + '^{commit}').decode().strip()


def tree_entries(commit):
    result = {}
    for record in git('ls-tree', '-r', '-z', commit).split(b'\0'):
        if not record:
            continue
        attributes, name = record.split(b'\t', 1)
        mode, kind, oid = attributes.decode().split()
        result[name.decode()] = (mode, kind, oid)
    return result


def read_blob(entries, name):
    entry = entries.get(name)
    if entry is None or entry[0] not in ('100644', '100755') or entry[1] != 'blob':
        raise ReleaseError('提交缺少普通文件，或存在符号链接/submodule：' + name)
    if int(git('cat-file', '-s', entry[2])) > MAX_FILE:
        raise ReleaseError('提交文件超出大小上限：' + name)
    return git('cat-file', 'blob', entry[2])


def build_package(commit):
    resolved = resolve_commit(commit)
    entries = tree_entries(resolved)
    buffer = io.BytesIO()
    files = []
    with tarfile.open(fileobj=buffer, mode='w', format=tarfile.USTAR_FORMAT) as archive:
        for name in PUBLIC_FILES:
            data = read_blob(entries, name)
            item = tarfile.TarInfo(name)
            item.size = len(data)
            item.mode = 0o644
            item.mtime = 0
            archive.addfile(item, io.BytesIO(data))
            files.append({'path': name, 'size': len(data), 'sha256': sha256(data)})
            if buffer.tell() > MAX_ARCHIVE:
                raise ReleaseError('发布包超出大小上限')
    archive = buffer.getvalue()
    manifest = json_bytes({'schema': 1, 'commit': resolved,
                           'archive_sha256': sha256(archive), 'files': files})
    validate_package(archive, manifest, resolved)
    return archive, manifest


def package(args):
    output = Path(args.output)
    if not output.is_absolute() or output.exists() or output.is_symlink():
        raise ReleaseError('--output 必须为绝对路径且不存在')
    if not output.parent.is_dir():
        raise ReleaseError('--output 的父目录必须已存在')
    resolved_output = output.parent.resolve() / output.name
    if resolved_output == ROOT or ROOT in resolved_output.parents:
        raise ReleaseError('--output 必须位于仓库外，避免混入工作区或公开根目录')
    archive, manifest = build_package(args.commit)
    output.mkdir(mode=0o700)
    for name, data in (('site.tar', archive), ('manifest.json', manifest)):
        fd = os.open(output / name, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, 'wb') as handle:
            handle.write(data)
    print('打包完成：' + str(output) + '；文件数=' + str(len(PUBLIC_FILES)))


def check_worktree(commit):
    if git('status', '--porcelain=v1', '--untracked-files=all').strip():
        raise ReleaseError('工作区不干净；拒绝部署')
    if git('symbolic-ref', '--quiet', '--short', 'HEAD').decode().strip() != 'master':
        raise ReleaseError('仅允许 master 分支部署')
    if resolve_commit('HEAD') != commit:
        raise ReleaseError('HEAD 与指定完整 commit 不一致')


def check_origin(commit):
    git('fetch', '--no-tags', 'origin', 'refs/heads/master:refs/remotes/origin/master')
    if resolve_commit('refs/remotes/origin/master') != commit:
        raise ReleaseError('指定 commit 尚未等于 fetch 后的 origin/master')


def check_committed_tools(commit):
    entries = tree_entries(commit)
    for name in ('scripts/release.py', 'scripts/release_remote.py', 'scripts/test_release.py',
                 'deploy.sh', 'deploy-mac.sh'):
        path = ROOT / name
        if path.is_symlink() or path.read_bytes() != read_blob(entries, name):
            raise ReleaseError('执行工具与指定提交不一致：' + name)
    return read_blob(entries, 'scripts/release_remote.py')


def preflight(commit):
    if os.environ.get('SKIP_LINT') == '1':
        raise ReleaseError('禁止 SKIP_LINT=1；无跳过质量检查选项')
    check_worktree(commit)
    check_origin(commit)
    source = check_committed_tools(commit)
    if not (ROOT / 'node_modules').is_dir() or shutil.which('npm') is None:
        raise ReleaseError('npm 或 node_modules 缺失；请先自行 npm ci，不会隐式安装')
    command(['npm', 'ls', '--depth=0'])
    command(['npm', 'run', 'lint'])
    command(['npm', 'run', 'check:refresh'])
    command(['npm', 'run', 'test:i18n'])
    command([sys.executable, '-B', '-m', 'unittest', 'discover', '-s', 'scripts', '-p', 'test_release.py'])
    check_worktree(commit)
    check_origin(commit)
    if source != check_committed_tools(commit):
        raise ReleaseError('检查期间发布工具发生变化')
    return source


def remote_input(source, archive, manifest, release_id, commit):
    arguments = [
        'base64.b64decode(' + repr(base64.b64encode(archive).decode('ascii')) + ')',
        'base64.b64decode(' + repr(base64.b64encode(manifest).decode('ascii')) + ')',
        repr(release_id), repr(commit), repr(sha256(archive)), repr(sha256(manifest)),
    ]
    return source + ('\nrun_remote(' + ', '.join(arguments) + ')\n').encode()


def deploy(args):
    if not args.confirm_production or not SHA.fullmatch(args.commit):
        raise ReleaseError('deploy 必须 --confirm-production 及 40 位完整小写 commit SHA')
    key = args.ssh_key or os.environ.get('SSH_KEY')
    if not key:
        raise ReleaseError('必须用 --ssh-key 或 SSH_KEY 提供私钥路径（脚本不读取私钥）')
    key_path = Path(key).expanduser()
    if not key_path.is_absolute():
        raise ReleaseError('SSH 私钥路径必须为绝对路径')
    if shutil.which('ssh') is None:
        raise ReleaseError('缺少 ssh 命令')
    source = preflight(args.commit)
    archive, manifest = build_package(args.commit)
    release_id = datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ')
    release_id += '-' + args.commit[:12] + '-' + secrets.token_hex(8)
    payload = remote_input(source, archive, manifest, release_id, args.commit)
    ssh = ['ssh', '-T', '-i', str(key_path), '-o', 'BatchMode=yes',
           '-o', 'IdentitiesOnly=yes', '-o', 'StrictHostKeyChecking=yes',
           '-o', 'ConnectTimeout=10', '-o', 'ConnectionAttempts=1',
           '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=2',
           SERVER, shlex.join(['sudo', '-n', 'python3', '-B', '-'])]
    print('生产事务 release id：' + release_id, flush=True)
    try:
        command(ssh, input=payload)
    except (subprocess.CalledProcessError, OSError, KeyboardInterrupt) as error:
        raise ReleaseError('远端事务未确认成功。SSH 中断可能导致结果未知，禁止盲目重试；'
                           '请由有权限的人员检查 /var/backups/yspace-releases/' + release_id +
                           '/deployment-receipt.json。CDN 旧缓存会触发保守回退，不会自动清缓存。') from error


def main(argv=None):
    parser = argparse.ArgumentParser(description='YSpace 白名单发布工具；默认仅显示帮助，不进行远端写入。')
    subparsers = parser.add_subparsers(dest='command')
    pack = subparsers.add_parser('package', help='从 git 对象打包，不访问生产')
    pack.add_argument('--commit', default='HEAD', help='提交引用，默认 HEAD')
    pack.add_argument('--output', required=True, help='仓库外绝对路径，目录必须全新且父目录已存在')
    production = subparsers.add_parser('deploy', help='显式确认后发布到固定生产目标')
    production.add_argument('--commit', required=True, help='已合并到 origin/master 的 40 位完整 SHA')
    production.add_argument('--confirm-production', action='store_true', help='明确授权本次生产发布')
    production.add_argument('--ssh-key', help='绝对私钥路径；否则使用 SSH_KEY，不读取私钥内容')
    args = parser.parse_args(argv)
    if args.command is None:
        parser.print_help()
        return 0
    try:
        if args.command == 'package':
            package(args)
        else:
            deploy(args)
    except (ReleaseError, subprocess.CalledProcessError, OSError, ValueError, tarfile.TarError) as error:
        print('发布工具失败：' + str(error), file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
