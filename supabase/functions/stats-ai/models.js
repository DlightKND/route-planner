export const models={
 'gpt-5.4-mini':'GPT-5.4 mini',
 'gpt-5.4-nano':'GPT-5.4 nano',
 'gpt-5.4':'GPT-5.4',
 'gpt-5.5':'GPT-5.5'
};
export const defaultModel='gpt-5.4-mini';
export const allowedModel=id=>typeof id==='string'&&Object.hasOwn(models,id);
