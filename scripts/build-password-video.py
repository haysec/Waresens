"""Build the original password-manager video with offline narration and burned-in captions.
Run scripts/narrate-password-course.ps1 on Windows first. Dev deps: pillow, imageio-ffmpeg.
"""
from pathlib import Path
import json, math, subprocess, wave, re
from PIL import Image, ImageDraw, ImageFont
import imageio_ffmpeg

ROOT = Path(__file__).resolve().parents[1]
SOURCE = json.loads((ROOT/'content/password_management_video_script.json').read_text(encoding='utf-8-sig'))
AUDIO = ROOT/'.demo/password-media-audio'
OUTPUT = ROOT/'content/media/native'
QA = ROOT/'.demo/password-media-qa'
OUTPUT.mkdir(parents=True, exist_ok=True); QA.mkdir(parents=True, exist_ok=True)
FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
BOLD = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
def font(size, bold=False): return ImageFont.truetype(BOLD if bold else FONT,size)
BG, PANEL, INK, MUTED, MINT, RED = '#0d121a','#192330','#f6f8fc','#b5c3d5','#7bdfbd','#ed626b'
FPS=12

def lines(text, f, width):
 d=ImageDraw.Draw(Image.new('RGB',(1,1))); out=[]; current=''
 for word in text.split():
  candidate=(current+' '+word).strip()
  if d.textlength(candidate,font=f)>width and current: out.append(current);current=word
  else: current=candidate
 if current:out.append(current)
 return out

def txt(d, xy, value, size=24, fill=INK, bold=False, width=None):
 f=font(size,bold); result=lines(value,f,width) if width else [value]
 for i,line in enumerate(result):d.text((xy[0],xy[1]+i*(size+9)),line,font=f,fill=fill)
 return len(result)*(size+9)

def check(d,x,y):
 d.ellipse((x,y,x+27,y+27),outline=MINT,width=2)
 d.line((x+7,y+14,x+12,y+20,x+22,y+8),fill=MINT,width=3)

def diagram(d,index,lang):
 x,y=835,174
 d.rounded_rectangle((x,y,x+373,y+360),radius=22,fill=PANEL)
 labels = ['COFFRE APPROUVÉ','COMPTE ENREGISTRÉ','PORTAIL CONNU','PROTECTION DU COFFRE','CONNEXION INATTENDUE','ACCÈS NOMINATIFS'] if lang=='fr' else ['APPROVED VAULT','SAVED ACCOUNT','KNOWN PORTAL','VAULT PROTECTION','UNEXPECTED SIGN-IN','NAMED ACCESS']
 txt(d,(x+24,y+22),labels[index],15,MINT,True)
 if index in (0,1):
  for row,label in enumerate(['MESSAGERIE','DOCUMENTS','RESSOURCES RH'] if lang=='fr' else ['EMAIL','DOCUMENTS','HR PORTAL']):
   yy=y+73+row*83
   d.rounded_rectangle((x+22,yy,x+349,yy+65),radius=10,fill='#253345')
   txt(d,(x+38,yy+10),label,15,INK,True)
   txt(d,(x+38,yy+34),'● ● ● ● ● ● ● ●',15,MUTED)
   check(d,x+299,yy+19)
 elif index==2:
  d.rounded_rectangle((x+22,y+77,x+349,y+129),radius=9,fill='#253345')
  txt(d,(x+36,y+94),'espace.atelier.example',19,MINT)
  txt(d,(x+28,y+158),'Favori habituel' if lang=='fr' else 'Usual bookmark',26,INK,True)
  txt(d,(x+28,y+207),'Vérifier avant de saisir' if lang=='fr' else 'Check before entering',20,MUTED,width=310)
  check(d,x+26,y+284)
  txt(d,(x+70,y+286),'Domaine attendu' if lang=='fr' else 'Expected domain',20,INK)
 elif index==3:
  d.arc((x+128,y+82,x+245,y+215),180,360,fill=MINT,width=9)
  d.rounded_rectangle((x+106,y+147,x+267,y+263),radius=17,fill='#253345',outline=MINT,width=2)
  d.ellipse((x+175,y+177,x+197,y+199),fill=MINT);d.line((x+186,y+197,x+186,y+223),fill=MINT,width=6)
  txt(d,(x+93,y+292),'PHRASE + MFA',22,INK,True)
 elif index==4:
  d.rounded_rectangle((x+28,y+74,x+345,y+258),radius=14,fill='#253345')
  txt(d,(x+51,y+94),'Connexion demandée' if lang=='fr' else 'Sign-in requested',21,INK,True,width=275)
  txt(d,(x+51,y+133),'Vous ne l’avez pas initiée.' if lang=='fr' else 'You did not start it.',18,MUTED,width=267)
  d.rounded_rectangle((x+52,y+196,x+321,y+240),radius=9,fill='#71353f')
  txt(d,(x+124,y+204),'Refuser' if lang=='fr' else 'Reject',21,INK,True)
  txt(d,(x+38,y+287),'Puis signaler' if lang=='fr' else 'Then report it',23,MINT,True)
 else:
  for xx,label in [(x+84,'Camille'),(x+285,'Nora')]:
   d.ellipse((xx-33,y+94,xx+33,y+160),fill='#30475a',outline=MINT,width=2)
   txt(d,(xx-10,y+109),label[0],28,INK,True)
   txt(d,(xx-37,y+180),label,20,INK)
  d.line((x+132,y+127,x+238,y+127),fill=MINT,width=4)
  d.polygon([(x+238,y+127),(x+222,y+118),(x+222,y+136)],fill=MINT)
  txt(d,(x+42,y+239),'Chacun son identité' if lang=='fr' else 'Each their own identity',21,MINT,True,width=298)
  txt(d,(x+42,y+290),'Droits adaptés au besoin' if lang=='fr' else 'Access matched to need',18,MUTED,width=298)

def background(scene,index,lang):
 im=Image.new('RGB',(1280,720),BG);d=ImageDraw.Draw(im)
 d.rounded_rectangle((58,42,104,88),radius=12,fill=RED)
 d.line((72,60,82,72,94,54),fill='white',width=3)
 txt(d,(122,48),'SensiApp',27,INK,True)
 txt(d,(910,55),'GUIDE VIDÉO / 06 ÉTAPES' if lang=='fr' else 'VIDEO GUIDE / 06 STEPS',16,MUTED)
 txt(d,(62,130),'GESTION DES MOTS DE PASSE' if lang=='fr' else 'PASSWORD MANAGEMENT',18,MINT,True)
 height=txt(d,(62,187),scene['title'],43,INK,True,width=700)
 start=max(318,203+height)
 for i,point in enumerate(scene['points']):
  yy=start+i*65;check(d,64,yy+3);txt(d,(110,yy),point,25,INK,width=656)
 diagram(d,index,lang)
 d.rounded_rectangle((58,560,1222,668),radius=14,fill='#111d28')
 txt(d,(62,688),f'{index+1:02d} / 06',13,MUTED)
 txt(d,(960,688),'Narration synthétique locale' if lang=='fr' else 'Local synthetic narration',13,MUTED)
 return im

def caption_chunks(text):
 result=[]
 for sentence in re.split(r'(?<=[.!?])\s+',text):
  result.extend(lines(sentence,font(22),1080))
 return [' '.join(result[i:i+2]) for i in range(0,len(result),2)]

metadata={}
for lang,scenes in SOURCE.items():
 scene_audio=[];durations=[];params=None
 for i in range(len(scenes)):
  source=AUDIO/f'{lang}-{i}.wav'
  with wave.open(str(source),'rb') as w:
   if params is None: params=w.getparams()
   assert (w.getnchannels(),w.getsampwidth(),w.getframerate())==params[:3]
   samples=w.readframes(w.getnframes());duration=w.getnframes()/w.getframerate()
  frames=math.ceil((duration+0.65)*FPS);duration=frames/FPS
  scene_audio.append(samples+b'\0'*(round(duration*params.framerate)*params.nchannels*params.sampwidth-len(samples)))
  durations.append(duration)
 combined=AUDIO/f'{lang}-full.wav'
 with wave.open(str(combined),'wb') as wav:
  wav.setparams(params);wav.writeframes(b''.join(scene_audio))
 silent=QA/f'password-manager-{lang}-silent.mp4'
 video=imageio_ffmpeg.write_frames(str(silent),(1280,720),fps=FPS,codec='libx264',quality=7,pix_fmt_out='yuv420p',macro_block_size=16,output_params=['-movflags','+faststart'])
 video.send(None)
 for index,(scene,duration) in enumerate(zip(scenes,durations)):
  base=background(scene,index,lang);chunks=caption_chunks(scene['narration']);weights=[len(c) for c in chunks];total=sum(weights)
  for n in range(round(duration*FPS)):
   t=n/(duration*FPS);weight=0;chunk=chunks[-1]
   for c,w in zip(chunks,weights):
    weight+=w
    if t<weight/total:chunk=c;break
   im=base.copy();d=ImageDraw.Draw(im)
   txt(d,(82,578),chunk,22,INK,width=1110)
   d.rounded_rectangle((154,693,851,699),radius=3,fill='#263446')
   d.rounded_rectangle((154,693,154+max(2,697*(index+t)/6),699),radius=3,fill=MINT)
   if n==round(duration*FPS/2):im.save(QA/f'{lang}-scene-{index+1}.png')
   video.send(im.tobytes())
 video.close()
 target=OUTPUT/f'password-manager-{lang}.mp4'
 subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(),'-y','-loglevel','error','-i',str(silent),'-i',str(combined),'-map','0:v:0','-map','1:a:0','-c:v','copy','-c:a','aac','-b:a','128k','-movflags','+faststart','-shortest',str(target)],check=True)
 (OUTPUT/f'password-manager-{lang}.txt').write_text('\n\n'.join(scene['title']+'\n'+scene['narration'] for scene in scenes),encoding='utf-8')
 metadata[lang]={'duration_seconds':sum(durations),'scenes':6,'voice':'Microsoft Hortense Desktop' if lang=='fr' else 'Microsoft Zira Desktop','audio':'AAC mono','video':'H264 1280x720 12fps','size':target.stat().st_size}
 print(lang,round(sum(durations),1),'seconds,',target.stat().st_size,'bytes',flush=True)
(QA/'metadata.json').write_text(json.dumps(metadata,indent=2),encoding='utf-8')
