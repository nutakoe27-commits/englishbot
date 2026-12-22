import type { Level } from "../tutorSettings";

export const pages: Record<string, [string,string]> = {
  "/": ["ИИ-репетитор по английскому с разбором ошибок на русском", "Попробуй разговор на английском, посмотри разбор I am agree и подбери занятие по уровню. Голос, чат, подкасты и интервальное повторение."],
  "/speaking": ["Разговорный английский с ИИ", "Послушай вопрос о планах после работы, запиши ответ или напечатай фразу. Сравни с образцом и продолжи беседу с ИИ."],
  "/level": ["Тест на уровень английского языка онлайн", "Проверь грамматику и словарный запас в 26 заданиях. Узнай примерный уровень CEFR и попробуй разговорное упражнение."],
  "/android": ["Английский с ИИ на Android", "Как установить English Tutor из RuStore, добавить веб-версию на главный экран и начать заниматься в браузере."],
  "/schools": ["English Tutor для школ английского языка", "Разговорная практика между уроками. Рассчитай стоимость мест для школы, посмотри кабинет преподавателя и условия подключения."],
};
export const storeUrl="https://www.rustore.ru/catalog/app/ru.krichigindocs.englishbot.twa";
export const publicLinks=[
  {label:"Практика",href:"/speaking"},{label:"Тест уровня",href:"/level"},
  {label:"Приложение",href:"/android"},{label:"Для школ",href:"/schools"},
];
export type Lesson = {id:string; level:Level; step:number; reverse:boolean};
export const topics: Record<string,{title:string; role:string; partner?:string; next?:string[]}> = {
  speaking:{title:"После работы",role:"friend asking about evening routines after work",next:["friend asking about evening routines after work","friend asking why a hobby helps you relax after work"]},
  level:{title:"Знакомство",role:"new classmate asking about interests and daily routines"},
};
export function lessonFrom(p:URLSearchParams):Lesson|undefined {
  const id=p.get("lesson")||"";
  if(!Object.hasOwnProperty.call(topics,id))return;
  const level=p.get("level")||"";
  const step=Number(p.get("step"));
  return {id,level:/^(A[12]|B[12]|C1)$/.test(level)?level as Level:"A2",
    step:Number.isInteger(step)&&step>=0&&step<(topics[id].next?.length||1)?step:0,
    reverse:p.get("role")==="partner"&&!!topics[id].partner};
}
export function practiceLink(id:string,level:string,step=0,reverse=false){
  return "/app?"+new URLSearchParams({lesson:id,level,step:String(step),role:reverse?"partner":"learner"});
}
