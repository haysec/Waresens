"""Validate the shipped bilingual password pack and its private assessment keys.

content/password_management.json is still written in the pre-i18n-migration bilingual shape
(title_fr/title_en, blocks with _fr/_en siblings) — see api/demo.py's seed_demo()
for why that file is left as-is. This script converts each module's blocks with the same
convert_legacy_block() the real seeders use, so validating this pack actually exercises the same
path production seeding does.
"""
from pathlib import Path
import json, sys
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from api.learning_schema import convert_legacy_block, validate_learning_content
from api.content import parse_content, grade
from api.platform import CourseInput, ModuleInput
from models import Module
pack=json.loads((ROOT/'content/password_management.json').read_text(encoding='utf-8-sig'))
assert pack['schema_version']==2 and len(pack['courses'])==4
counts={'courses':0,'modules':0,'questions':0,'cards':0,'video_blocks':0}
for course in pack['courses']:
 CourseInput(title=course['title_fr'],description=course.get('description_fr',''),category=course.get('category','other'),level=course.get('level',1))
 assert course['title_en'] and course['description_en']
 counts['courses']+=1
 for item in course['modules']:
  new_blocks,block_english=[],{}
  for i,old_block in enumerate(item['content']['blocks']):
   converted,english=convert_legacy_block(old_block,i)
   new_blocks.append(converted)
   if english:block_english[converted['id']]=english
  content={'type':'learning_blocks','schema_version':2,'blocks':new_blocks}
  ModuleInput(title=item['title_fr'],content_type='learning_blocks',content=content)
  raw=validate_learning_content(content)
  module=Module(id=1,course_id=1,title=item['title_fr'],content_type='learning_blocks',article_fr=json.dumps(raw,ensure_ascii=False))
  counts['modules']+=1
  for b in raw['blocks']:
   counts['cards']+=len(b.get('cards',[]));counts['video_blocks']+=b['kind']=='video'
   counts['questions']+=b['kind'] in ('mcq_single','mcq_multiple','true_false','scenario')
   if b['kind']=='video':
    assert b['url'].startswith('/media/native/')
    assert (ROOT/'content'/b['url'].lstrip('/')).stat().st_size>10000
  translations={'blocks':block_english}
  for lang in ('fr','en'):
   public,marking,steps=parse_content(module,lang,translations if lang=='en' else None)
   assert '"correct_answer"' not in json.dumps(public) and '"explanation"' not in json.dumps(public)
   correct={k:r['expected'] for k,r in marking.items()}
   assert grade(correct,marking,70)['score']==100
   wrong={}
   for k,r in marking.items():
    expected=r['expected']
    if r['kind']=='ack':wrong[k]=True
    elif type(expected) is bool:wrong[k]=not expected
    elif isinstance(expected,list):wrong[k]=[i for i in range(r['choices']) if i not in expected] or expected[:-1]
    else:wrong[k]=(expected+1)%r['choices']
   assert grade(wrong,marking,70)['score']==0
   try:grade({k:True for k,r in marking.items() if r['kind']=='ack'},marking,70)
   except ValueError:pass
   else:raise AssertionError('Acknowledgements cannot pass the assessed module')
 print('VALID:',course['title_fr'])
print('PASS:',json.dumps(counts),'— both languages, media, grading and private keys')
