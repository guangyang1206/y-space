"""仅由已合并提交的 release.py 通过 SSH stdin 执行；无远端绕过开关。"""

import base64
import contextlib
import ctypes
import fcntl
import hashlib
import http.client
import io
import json
import os
from pathlib import Path, PurePosixPath
import pwd
import re
import signal
import socket
import ssl
import stat
import subprocess
import tarfile
import urllib.error
import urllib.parse
import urllib.request


PUBLIC_FILES = tuple(sorted("""
about/index.html
assets/css/global.css
assets/i18n/en.json
assets/i18n/zh.json
assets/images/apple-touch-icon.png
assets/images/avatar.png
assets/images/favicon.svg
assets/images/logo.svg
assets/images/og-cover.svg
assets/js/head-boot.js
assets/js/hero-field.js
assets/js/i18n.js
assets/js/site.js
assets/partials/footer.html
assets/partials/header.html
assets/vendor/three/LICENSE
assets/vendor/three/three.core.min.js
assets/vendor/three/three.module.min.js
blog/access-control-models/index.html
blog/index.html
blog/launching-a-personal-portal/index.html
demos/model-router/favicon.svg
demos/model-router/flow-data.js
demos/model-router/index.html
demos/model-router/poster-en.png
demos/model-router/poster-zh.png
demos/model-router/preview.js
demos/model-router/scene-preview.html
demos/model-router/scene.css
demos/model-router/scene.js
demos/model-router/verified-traces.json
index.html
legal/index.html
lessons/deploy-static-site/article-full.html
lessons/deploy-static-site/wechat-article-mp.html
projects/ai-explainer/index.html
projects/index.html
projects/personal-portal/index.html
resume/index.html
robots.txt
sitemap.xml
tools/og-export.html
""".split()))
SITE = Path('/var/www/my-space')
BACKUPS = Path('/var/backups/yspace-releases')
HOST = 'yeranyang.com'
MAX_FILE = 32 * 1024 * 1024
MAX_ARCHIVE = 256 * 1024 * 1024
SHA = re.compile(r'[0-9a-f]{40}')
DIGEST = re.compile(r'[0-9a-f]{64}')
RELEASE_ID = re.compile(r'[0-9]{8}T[0-9]{6}Z-[0-9a-f]{12}-[0-9a-f]{16}')


class ReleaseError(RuntimeError):
    pass


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def json_bytes(value):
    return (json.dumps(value, ensure_ascii=False, indent=2, sort_keys=True) + '\n').encode()


def safe_name(name):
    path = PurePosixPath(name)
    if (not name or path.is_absolute() or str(path) != name or
            any(part in ('.', '..', '.git') for part in path.parts) or
            '\\' in name or '\x00' in name):
        raise ReleaseError('归档路径不安全：' + repr(name))
    return name


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ReleaseError('JSON 存在重复字段：' + key)
        result[key] = value
    return result


def validate_package(archive, manifest_bytes, commit):
    if len(archive) > MAX_ARCHIVE or len(manifest_bytes) > 128 * 1024:
        raise ReleaseError('发布包超出大小上限')
    manifest = json.loads(manifest_bytes, object_pairs_hook=unique_object)
    if (manifest.get('schema') != 1 or not SHA.fullmatch(commit) or
            manifest.get('commit') != commit or
            manifest.get('archive_sha256') != sha256(archive)):
        raise ReleaseError('发布包 commit 或 archive hash 校验失败')
    entries = manifest.get('files')
    if not isinstance(entries, list) or len(entries) != len(PUBLIC_FILES):
        raise ReleaseError('公开文件数量不符')
    expected = {}
    for entry in entries:
        name = safe_name(entry['path'])
        size = entry['size']
        if (name in expected or name not in PUBLIC_FILES or type(size) is not int or
                not 0 <= size <= MAX_FILE or not DIGEST.fullmatch(entry['sha256'])):
            raise ReleaseError('manifest 条目不合法：' + name)
        expected[name] = entry
    if set(expected) != set(PUBLIC_FILES):
        raise ReleaseError('公开白名单不完整')
    content = {}
    with tarfile.open(fileobj=io.BytesIO(archive), mode='r:') as package:
        for member in package:
            name = safe_name(member.name)
            if (name in content or name not in expected or
                    member.type not in (tarfile.REGTYPE, tarfile.AREGTYPE) or
                    member.pax_headers or member.size != expected[name]['size']):
                raise ReleaseError('tar 路径、类型、大小或重复条目不合法：' + name)
            data = package.extractfile(member).read(MAX_FILE + 1)
            if len(data) != member.size or sha256(data) != expected[name]['sha256']:
                raise ReleaseError('文件 hash 校验失败：' + name)
            content[name] = data
    if set(content) != set(expected):
        raise ReleaseError('tar 丢失公开文件')
    return manifest, content


def require_directory(path, protected=False):
    info = path.lstat()
    if not stat.S_ISDIR(info.st_mode):
        raise ReleaseError('目标不是无符号链接的真实目录：' + str(path))
    if protected and (info.st_uid not in (0, os.geteuid()) or info.st_mode & 0o022):
        raise ReleaseError('父目录必须由执行用户持有且不可被其他用户写入：' + str(path))


def trusted_site_owners():
    # The existing site may belong to the fixed SSH deployment account.
    # Do not trust an arbitrary owner or caller-supplied sudo environment value.
    return {0, pwd.getpwnam('ubuntu').pw_uid}


def walk_error(error):
    raise error


def check_site_permissions(root):
    allowed = trusted_site_owners()

    def check(path, directory=False):
        info = path.lstat()
        correct_type = stat.S_ISDIR(info.st_mode) if directory else stat.S_ISREG(info.st_mode)
        if not correct_type or info.st_uid not in allowed or info.st_mode & 0o022:
            raise ReleaseError('站点必须由 root/ubuntu 持有、不可被组或其他用户写入且无链接：' + str(path))

    check(root, directory=True)
    for parent, dirs, names in os.walk(root, followlinks=False, onerror=walk_error):
        for name in dirs:
            check(Path(parent) / name, directory=True)
        for name in names:
            check(Path(parent) / name)


def inventory(root):
    require_directory(root)
    files, directories = {}, []
    for parent, dirs, names in os.walk(root, followlinks=False, onerror=walk_error):
        dirs.sort()
        names.sort()
        for name in dirs:
            path = Path(parent) / name
            require_directory(path)
            directories.append(safe_name(path.relative_to(root).as_posix()))
        for name in names:
            path = Path(parent) / name
            rel = safe_name(path.relative_to(root).as_posix())
            before = path.lstat()
            if not stat.S_ISREG(before.st_mode):
                raise ReleaseError('站点包含符号链接或特殊文件：' + rel)
            fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
            with os.fdopen(fd, 'rb') as handle:
                opened = os.fstat(handle.fileno())
                if (opened.st_dev, opened.st_ino) != (before.st_dev, before.st_ino):
                    raise ReleaseError('站点文件在读取时发生变化：' + rel)
                digest = hashlib.sha256()
                for chunk in iter(lambda: handle.read(1024 * 1024), b''):
                    digest.update(chunk)
            after = path.lstat()
            if (before.st_size, before.st_mtime_ns, before.st_ino) != (
                    after.st_size, after.st_mtime_ns, after.st_ino):
                raise ReleaseError('站点文件在读取时发生变化：' + rel)
            files[rel] = {'size': before.st_size, 'sha256': digest.hexdigest()}
    return {'files': files, 'directories': sorted(directories)}


def verify_tree(root, expected):
    if inventory(root) != expected:
        raise ReleaseError('站点全量文件校验失败：' + str(root))


def backup_site(site, directory, before):
    archive_path = directory / 'previous-site.tar'
    with tarfile.open(archive_path, 'x', format=tarfile.PAX_FORMAT) as archive:
        for name in before['directories']:
            archive.add(site / name, arcname=name, recursive=False)
        for name in sorted(before['files']):
            archive.add(site / name, arcname=name, recursive=False)
    seen, dirs = {}, []
    with tarfile.open(archive_path, 'r:') as archive:
        for member in archive:
            name = safe_name(member.name)
            if name in seen or name in dirs:
                raise ReleaseError('备份存在重复条目')
            if member.isdir():
                dirs.append(name)
            elif member.isfile():
                digest = hashlib.sha256()
                stream = archive.extractfile(member)
                for chunk in iter(lambda: stream.read(1024 * 1024), b''):
                    digest.update(chunk)
                seen[name] = {'size': member.size, 'sha256': digest.hexdigest()}
            else:
                raise ReleaseError('备份存在非普通文件')
    if {'files': seen, 'directories': sorted(dirs)} != before:
        raise ReleaseError('备份回读校验失败')
    verify_tree(site, before)
    digest = hashlib.sha256()
    with archive_path.open('rb') as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b''):
            digest.update(chunk)
    (directory / 'previous-manifest.json').write_bytes(json_bytes({
        'archive_sha256': digest.hexdigest(), **before,
    }))
    return digest.hexdigest()


def exchange(left, right):
    libc = ctypes.CDLL(None, use_errno=True)
    function = getattr(libc, 'renameat2', None)
    if function is None:
        raise ReleaseError('系统缺少 renameat2；拒绝非原子部署')
    function.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
    function.restype = ctypes.c_int
    if function(-100, os.fsencode(left), -100, os.fsencode(right), 2) != 0:
        error = ctypes.get_errno()
        raise OSError(error, os.strerror(error))


def probe_exchange(directory, site):
    if directory.stat().st_dev != site.parent.stat().st_dev:
        raise ReleaseError('备份探测目录与站点必须处于同一文件系统')
    left, right = directory / 'exchange-probe-a', directory / 'exchange-probe-b'
    left.mkdir(mode=0o700)
    right.mkdir(mode=0o700)
    exchange(left, right)


@contextlib.contextmanager
def deployment_lock(directory):
    require_directory(directory, protected=True)
    flags = os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW
    fd = os.open(directory / '.deploy.lock', flags, 0o600)
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid() or info.st_mode & 0o077:
            raise ReleaseError('发布锁权限不安全')
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise ReleaseError('另一部署正在执行，拒绝并发发布') from error
        yield
    finally:
        os.close(fd)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, message, headers, newurl):
        return None


class OriginTLSConnection(http.client.HTTPSConnection):
    def connect(self):
        if self.host != HOST or self.port != 443 or self._tunnel_host:
            raise ReleaseError('源站 TLS 目标不合法')
        raw = socket.create_connection(('127.0.0.1', 443), self.timeout)
        try:
            self.sock = ssl.create_default_context().wrap_socket(raw, server_hostname=HOST)
        except BaseException:
            raw.close()
            raise


class OriginTLSHandler(urllib.request.HTTPSHandler):
    def https_open(self, request):
        return self.do_open(OriginTLSConnection, request)


def open_checked(opener, request, label):
    try:
        return opener.open(request, timeout=15)
    except urllib.error.HTTPError as error:
        # Support the checked-in HTTP -> HTTPS configuration, without following
        # arbitrary redirects or accidentally checking the CDN as the origin.
        expected = 'https://' + HOST + urllib.parse.urlsplit(request.full_url).path
        redirect = error.headers.get('Location') if error.headers else None
        eligible = label == 'origin' and error.code in (301, 302, 307, 308) and redirect == expected
        if not eligible:
            error.close()
            raise
        error.close()
        origin = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect(), OriginTLSHandler())
        secure = urllib.request.Request(expected, headers={'Host': HOST, 'Accept-Encoding': 'identity'})
        return origin.open(secure, timeout=15)


def check_http(files, public=True):
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    results = {}
    endpoints = [('origin', 'http://127.0.0.1')]
    if public:
        endpoints.append(('public', 'https://' + HOST))
    for name in sorted(files):
        expected = files[name]
        for label, base in endpoints:
            url = base + '/' + urllib.parse.quote(name, safe='/')
            request = urllib.request.Request(url, headers={'Host': HOST, 'Accept-Encoding': 'identity'})
            with open_checked(opener, request, label) as response:
                data = response.read(expected['size'] + 1)
                if (response.status != 200 or len(data) != expected['size'] or
                        sha256(data) != expected['sha256']):
                    raise ReleaseError(label + ' HTTP 状态或内容 hash 不匹配：' + name)
            results[label + '/' + name] = expected['sha256']
    return results


def write_receipt(directory, receipt):
    with (directory / 'deployment-receipt.json').open('w', encoding='utf-8') as handle:
        json.dump(receipt, handle, ensure_ascii=False, sort_keys=True, indent=2)
        handle.write('\n')
        handle.flush()
        os.fsync(handle.fileno())


@contextlib.contextmanager
def defer_signals():
    previous = signal.pthread_sigmask(signal.SIG_BLOCK, {signal.SIGTERM, signal.SIGHUP, signal.SIGINT})
    try:
        yield
    finally:
        signal.pthread_sigmask(signal.SIG_SETMASK, previous)


def transaction(archive, manifest_bytes, release_id, commit, archive_hash, manifest_hash):
    if (not RELEASE_ID.fullmatch(release_id) or not SHA.fullmatch(commit) or
            release_id.split('-')[1] != commit[:12] or
            sha256(archive) != archive_hash or sha256(manifest_bytes) != manifest_hash):
        raise ReleaseError('传输参数或内容 hash 不合法')
    manifest, contents = validate_package(archive, manifest_bytes, commit)
    for path in (Path('/'), SITE.parent.parent, SITE.parent, BACKUPS.parent):
        require_directory(path, protected=True)
    check_site_permissions(SITE)
    try:
        BACKUPS.mkdir(mode=0o700)
    except FileExistsError:
        pass
    require_directory(BACKUPS, protected=True)
    if BACKUPS.stat().st_mode & 0o077:
        raise ReleaseError('备份父目录权限必须为 0700')
    with deployment_lock(BACKUPS):
        directory = BACKUPS / release_id
        directory.mkdir(mode=0o700)
        stage = SITE.parent / ('.yspace-' + release_id)
        if stage.exists() or stage.is_symlink():
            raise ReleaseError('临时站点已存在；拒绝重试相同 release id')
        receipt = {
            'release_id': release_id, 'commit': commit, 'state': 'preparing',
            'archive_sha256': archive_hash, 'manifest_sha256': manifest_hash,
            'files': manifest['files'], 'backup_directory': str(directory),
            'retained_directory': str(stage),
            'cache_policy': '不清理 CDN；公共缓存旧内容会触发保守回退',
        }
        switched = False
        before = None
        try:
            write_receipt(directory, receipt)
            (directory / 'site.tar').write_bytes(archive)
            (directory / 'manifest.json').write_bytes(manifest_bytes)
            subprocess.run(['nginx', '-t'], check=True)
            probe_exchange(directory, SITE)
            before = inventory(SITE)
            if 'index.html' not in before['files']:
                raise ReleaseError('原站点缺少 index.html，拒绝切换异常目标')
            old_public = {name: data for name, data in before['files'].items() if name in PUBLIC_FILES}
            receipt['previous_origin_http_sha256'] = check_http(old_public, public=False)
            receipt['previous_archive_sha256'] = backup_site(SITE, directory, before)
            stage.mkdir(mode=0o700)
            for name, data in contents.items():
                target = stage / name
                target.parent.mkdir(parents=True, exist_ok=True, mode=0o755)
                with target.open('xb') as handle:
                    handle.write(data)
                    handle.flush()
                    os.fsync(handle.fileno())
                target.chmod(0o644)
            for parent, dirs, _ in os.walk(stage):
                for name in dirs:
                    (Path(parent) / name).chmod(0o755)
            stage.chmod(0o755)
            expected = inventory(stage)
            if expected['files'] != {entry['path']: {'size': entry['size'], 'sha256': entry['sha256']}
                                     for entry in manifest['files']}:
                raise ReleaseError('邻接目录准备后校验失败')
            check_site_permissions(SITE)
            verify_tree(SITE, before)
            receipt['state'] = 'switching'
            write_receipt(directory, receipt)
            with defer_signals():
                exchange(SITE, stage)
                switched = True
            verify_tree(SITE, expected)
            receipt['http_sha256'] = check_http(expected['files'])
            verify_tree(SITE, expected)
            receipt['state'] = 'deployed'
            write_receipt(directory, receipt)
            return receipt
        except BaseException as error:
            receipt['error'] = str(error)
            receipt['state'] = 'failed-before-switch'
            if switched:
                try:
                    with defer_signals():
                        exchange(SITE, stage)
                        switched = False
                    verify_tree(SITE, before)
                    receipt['rollback_http_sha256'] = check_http(old_public, public=False)
                    receipt['state'] = 'rolled-back'
                    stage.chmod(0o700)
                except BaseException as rollback_error:
                    receipt['state'] = 'rollback-verification-failed'
                    receipt['rollback_error'] = str(rollback_error)
            write_receipt(directory, receipt)
            raise ReleaseError('发布失败，状态=' + receipt['state'] + '；回执=' +
                               str(directory / 'deployment-receipt.json') + '；原因=' + str(error)) from error


def run_remote(archive, manifest_bytes, release_id, commit, archive_hash, manifest_hash):
    if os.geteuid() != 0:
        raise ReleaseError('远端必须通过 sudo -n 执行')
    os.umask(0o077)

    def interrupted(signum, frame):
        raise ReleaseError('远端收到中断信号：' + str(signum))

    for signum in (signal.SIGTERM, signal.SIGHUP, signal.SIGINT):
        signal.signal(signum, interrupted)
    result = transaction(archive, manifest_bytes, release_id, commit, archive_hash, manifest_hash)
    print(json.dumps(result, ensure_ascii=False, sort_keys=True))
