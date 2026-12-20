"""Exercise optional local AI boundaries with an in-memory model transport, never a real model."""
import json
import bcrypt
import httpx
import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, select
from models import Course, Module, Organization, Team, User
from api.platform_models import TeamManager
from api.main import create_app

HEADERS={"X-Sensi-Request":"1"}
PASSWORD="Tests-Local-2026!"
ORG_ID=1

@pytest.fixture
def app(tmp_path,monkeypatch):
 monkeypatch.delenv("SENSI_OLLAMA_URL",raising=False)
 monkeypatch.delenv("SENSI_OLLAMA_MODEL",raising=False)
 monkeypatch.setenv("SENSI_UPLOAD_DIR",str(tmp_path/"uploads"))
 application=create_app("sqlite:///"+str(tmp_path/"ai.sqlite"),"local-ai-testing-secret-"*3,create_tables=True,secure_cookies=False)
 with Session(application.state.engine) as session:
  session.add(Organization(id=ORG_ID,name="Test Org",slug="default")); session.flush()
  session.add(Team(id=1,name="Learners",level=3,organization_id=ORG_ID)); session.flush()
  hashed=bcrypt.hashpw(PASSWORD.encode(),bcrypt.gensalt(rounds=4)).decode()
  for uid,role in [(1,"admin"),(2,"user")]:
   session.add(User(id=uid,email=f"ai{uid}@example.test",name=role,role=role,hashed_password=hashed,organization_id=ORG_ID,team_id=1 if role=="user" else None))
  session.add(User(id=9,email="ai9@example.test",name="superadmin",role="superadmin",hashed_password=hashed,organization_id=None))
  for cid,status in [(1,"published"),(2,"draft")]:
   session.add(Course(id=cid,title="Vérifier",category="phishing",status=status,organization_id=ORG_ID))
   session.add(Module(id=cid,course_id=cid,title="Un canal connu",content_type="article",article_fr="Appelez un numéro déjà connu.",article_en="Call a number you already know."))
  session.commit()
 yield application
 application.state.engine.dispose()

def login(app,uid=1):
 client=TestClient(app)
 assert client.post("/api/native/login",headers=HEADERS,json={"email":f"ai{uid}@example.test","password":PASSWORD}).status_code==200
 return client

def fake_model(monkeypatch,payload,captured=None):
 monkeypatch.setenv("SENSI_OLLAMA_URL","http://local-model.test:11434")
 monkeypatch.setenv("SENSI_OLLAMA_MODEL","test-model")
 original=httpx.AsyncClient
 def handler(request):
  if captured is not None: captured.append(json.loads(request.content))
  return httpx.Response(200,json={"message":{"content":payload}})
 monkeypatch.setattr("api.assistance.httpx.AsyncClient",lambda **kwargs:original(transport=httpx.MockTransport(handler),**kwargs))

def test_ai_disabled_and_rbac(app):
 with login(app) as admin:
  assert admin.get("/api/native/ai/status").json()["enabled"] is False
  assert admin.post("/api/native/superadmin/ai/course-draft",headers=HEADERS,json={"prompt":"Create phishing training"}).status_code==403
 with login(app,9) as superadmin:
  assert superadmin.post("/api/native/superadmin/ai/course-draft",headers=HEADERS,json={"prompt":"Create phishing training"}).status_code==503
 with login(app,2) as learner:
  assert learner.post("/api/native/superadmin/ai/course-draft",headers=HEADERS,json={"prompt":"Create phishing training"}).status_code==403
  assert learner.post("/api/native/manager/analysis",headers=HEADERS,json={}).status_code==403

def test_tutor_rejects_unpublished_and_cross_origin(app,monkeypatch):
 fake_model(monkeypatch,"Verify with a known channel.")
 with login(app,2) as learner:
  assert learner.post("/api/native/assistant",headers=HEADERS,json={"question":"What can I do?","module_id":2}).status_code==404
  assert learner.post("/api/native/assistant",headers={**HEADERS,"Origin":"https://untrusted.example"},json={"question":"What can I do?","module_id":1}).status_code==403
  result=learner.post("/api/native/assistant",headers=HEADERS,json={"question":"What can I do?","module_id":1})
  assert result.status_code==200 and result.json()["sources"][0]["module_id"]==1

def test_invalid_draft_never_creates_course(app,monkeypatch):
 fake_model(monkeypatch,'{"title":"Incomplete"}')
 with login(app,9) as superadmin:
  result=superadmin.post("/api/native/superadmin/ai/course-draft",headers=HEADERS,json={"prompt":"Create phishing training"})
  assert result.status_code==422
 with Session(app.state.engine) as session:
  assert len(session.exec(select(Course)).all())==2

def test_valid_draft_is_reviewable_not_persisted(app,monkeypatch):
 block={"id":"pause","kind":"text","title":"Vérifier","body":"Vérifiez par un canal connu."}
 course={"title":"Phishing","description":"Apprendre à vérifier.","category":"phishing","level":1,
 "modules":[{"title":"Vérifier","content_type":"learning_blocks","content":{"type":"learning_blocks","schema_version":2,"blocks":[block]}}]}
 captured=[]
 fake_model(monkeypatch,json.dumps(course),captured)
 with login(app,9) as superadmin:
  result=superadmin.post("/api/native/superadmin/ai/course-draft",headers=HEADERS,json={"prompt":"Create phishing training"})
  assert result.status_code==200
  assert result.json()["review_required"] is True and result.json()["course"]["title"]=="Phishing"
  assert captured[0]["format"]["type"]=="object"
 with Session(app.state.engine) as session:
  assert len(session.exec(select(Course)).all())==2


def test_manager_analysis_excludes_unassessed_and_unverified_progress(app,monkeypatch):
 from models import Progress, QuizAttempt, Team
 with Session(app.state.engine) as session:
  hashed=session.get(User,2).hashed_password
  session.add(User(id=3,email='ai3@example.test',name='Manager',role='manager',hashed_password=hashed,organization_id=ORG_ID))
  session.add(User(id=4,email='ai4@example.test',name='Other team',role='user',hashed_password=hashed,organization_id=ORG_ID))
  session.flush()
  session.add(Team(id=10,name='Managed',organization_id=ORG_ID))
  session.add(Team(id=20,name='Other',organization_id=ORG_ID))
  session.flush()
  session.add(TeamManager(team_id=10,user_id=3))
  session.get(User,2).team_id=10
  session.get(User,4).team_id=20
  session.add(QuizAttempt(user_id=2,module_id=1,score=40,raw_score=2,max_score=5,passed=False))
  session.add(QuizAttempt(user_id=2,module_id=1,score=100,raw_score=0,max_score=0,passed=True))
  session.add(QuizAttempt(user_id=4,module_id=1,score=100,raw_score=1,max_score=1,passed=True))
  session.add(Progress(user_id=2,module_id=1,completion_pct=100))
  session.add(Progress(user_id=2,module_id=2,completion_pct=50))
  session.commit()
 captured=[]
 fake_model(monkeypatch,'One assessed attempt. More practice would help.',captured)
 with login(app,3) as manager:
  response=manager.post('/api/native/manager/analysis',headers=HEADERS,json={'lang':'en'})
  assert response.status_code==200,response.text
  expected={'learners':1,'recorded_attempts':1,'average_attempt_score':40.0}
  assert response.json()['statistics']==expected
  prompt=json.loads(captured[0]['messages'][1]['content'])
  assert prompt==expected
  assert 'completed_module_records' not in json.dumps(captured)
  assert 'started_module_records' not in json.dumps(captured)

def test_manager_analysis_without_assessments_has_no_average(app,monkeypatch):
 from models import Progress, QuizAttempt
 with Session(app.state.engine) as session:
  session.add(QuizAttempt(user_id=2,module_id=1,score=100,raw_score=0,max_score=0,passed=True))
  session.add(Progress(user_id=2,module_id=1,completion_pct=100))
  session.commit()
 fake_model(monkeypatch,'No assessment data available.')
 with login(app) as admin:
  result=admin.post('/api/native/manager/analysis',headers=HEADERS,json={})
  assert result.status_code==200
  assert result.json()['statistics']=={'learners':1,'recorded_attempts':0,'average_attempt_score':None}
