import json
import bcrypt
import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, select
from api.main import create_app
from api.media_progress import MediaBookmark
from api.models import NativeProgress
from models import Course, Module, Organization, Progress, QuizAttempt, Team, User

H = {'X-Sensi-Request': '1'}
ORG_ID = 1

@pytest.fixture
def video_app(tmp_path, monkeypatch):
    monkeypatch.setenv('SENSI_SMTP_ENABLED', 'false')
    monkeypatch.setenv('SENSI_REMINDERS_ENABLED', 'false')
    app = create_app('sqlite:///' + str(tmp_path / 'video.sqlite'), 'video-test-secret-' * 4,
                     create_tables=True, secure_cookies=False)
    hashed = bcrypt.hashpw(b'Video-Test!2026', bcrypt.gensalt(rounds=4)).decode()
    with Session(app.state.engine) as s:
        s.add(Organization(id=ORG_ID, name='Test Org', slug='default')); s.flush()
        # An Essential team: course 1 (Essential) is attributed, course 3 (Reinforced) is not.
        s.add(Team(id=1, name='Team', level=1, organization_id=ORG_ID)); s.flush()
        s.add(User(id=1, name='Learner', email='video@example.test', hashed_password=hashed, team_id=1, organization_id=ORG_ID))
        s.add(User(id=2, name='Other', email='other@example.test', hashed_password=hashed, team_id=1, organization_id=ORG_ID))
        for cid, status, level in [(1, 'published', 1), (2, 'draft', 1), (3, 'published', 2)]:
            s.add(Course(id=cid, title='Vidéo', category='phishing', status=status, level=level, organization_id=ORG_ID))
        s.flush()
        for mid in (1, 2, 3):
            s.add(Module(id=mid, course_id=mid, title='Vidéo', content_type='video',
                         content_url_fr='/media/native/reflexes-fr.mp4', content_url_en='/media/native/reflexes-en.mp4'))
        s.add(Module(id=4, course_id=1, title='Article', content_type='article', article_fr='Un texte.'))
        s.commit()
    yield app
    app.state.engine.dispose()

@pytest.fixture
def video_client(video_app):
    with TestClient(video_app) as c:
        assert c.post('/api/native/login', headers=H, json={'email':'video@example.test','password':'Video-Test!2026'}).status_code == 200
        yield c

def data(c, seconds=12.5, **overrides):
    body = {'version': c.get('/api/native/modules/1/media-progress?lang=fr').json()['version'],
            'block_id': 'legacy-content', 'seconds': seconds}
    return {**body, **overrides}

def test_bookmark_roundtrip_and_score_independence(video_client, video_app):
    c = video_client
    before = c.get('/api/native/modules/1').json()['progress']
    assert c.patch('/api/native/modules/1/media-progress?lang=fr', headers=H, json=data(c)).status_code == 200
    assert c.get('/api/native/modules/1/media-progress?lang=fr').json()['bookmarks'][0]['seconds'] == 12.5
    assert c.get('/api/native/modules/1/media-progress?lang=en').json()['bookmarks'][0]['seconds'] == 0
    assert c.get('/api/native/modules/1').json()['progress'] == before
    with Session(video_app.state.engine) as s:
        assert not s.exec(select(QuizAttempt)).all()
        assert not s.exec(select(Progress)).all()
        assert len(s.exec(select(MediaBookmark)).all()) == 1
    c.post('/api/native/login', headers=H, json={'email':'other@example.test','password':'Video-Test!2026'})
    assert c.get('/api/native/modules/1/media-progress').json()['bookmarks'][0]['seconds'] == 0

@pytest.mark.parametrize('seconds', [-1, 86401, True, '12', None])
def test_invalid_seconds(video_client, seconds):
    assert video_client.patch('/api/native/modules/1/media-progress', headers=H, json=data(video_client, seconds)).status_code == 422

@pytest.mark.parametrize('mid', [2, 3, 999])
def test_bookmark_access_boundaries(video_client, mid):
    assert video_client.get(f'/api/native/modules/{mid}/media-progress').status_code == 404
    assert video_client.patch(f'/api/native/modules/{mid}/media-progress', headers=H, json=data(video_client)).status_code == 404

def test_nonvideo_and_header_rejected(video_client):
    c = video_client
    assert c.patch('/api/native/modules/1/media-progress', json=data(c)).status_code == 403
    assert c.patch('/api/native/modules/1/media-progress', headers=H, json=data(c, block_id='unknown')).status_code == 422
    version = c.get('/api/native/modules/4/media-progress').json()['version']
    assert c.patch('/api/native/modules/4/media-progress', headers=H, json=data(c, version=version)).status_code == 422

def test_content_version_resets_bookmark(video_client, video_app):
    c = video_client; old = data(c)
    assert c.patch('/api/native/modules/1/media-progress', headers=H, json=old).status_code == 200
    with Session(video_app.state.engine) as s:
        s.get(Module, 1).content_url_fr = '/media/new.mp4'; s.commit()
    current = c.get('/api/native/modules/1/media-progress').json()
    assert current['version'] != old['version']
    assert current['bookmarks'][0]['seconds'] == 0
    assert c.patch('/api/native/modules/1/media-progress', headers=H, json=old).status_code == 409
    assert c.patch('/api/native/modules/1/media-progress', headers=H, json=data(c, 6)).status_code == 200
    assert c.get('/api/native/modules/1/media-progress').json()['bookmarks'][0]['seconds'] == 6

