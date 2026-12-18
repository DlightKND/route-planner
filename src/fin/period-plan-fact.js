import {mountTree} from './plan-fact-controller.js';
import {buildPeriodPlanFact} from './plan-fact-view.js';
import {buildTaskPlanFact} from './task-plan-fact.js';
import {buildTripPlanFact} from './trip-plan-fact.js';

// Финансы периода в «Статистике» — та же таблица план-факта, что у заявки,
// задания и выезда. Задания и выезды подгружаются, когда их раскрывают.
export function mountPeriodPlanFact(options){
 return mountTree(options,'period',buildPeriodPlanFact,{task:buildTaskPlanFact,trip:buildTripPlanFact});
}
