// One stable schema for all batch sizes avoids a new schema compilation for
// every request. Positional roles and ids are additionally validated locally.
export const TRANSLATION_FORMAT=Object.freeze({
  type:'json_schema',name:'translation_batch_v1',strict:true,
  schema:{type:'object',properties:{translations:{type:'array',minItems:1,maxItems:24,items:{type:'array',minItems:3,maxItems:3,items:{anyOf:[{type:'integer',minimum:0,maximum:23},{type:'string'}]}}}},required:['translations'],additionalProperties:false}
});

export const IMAGE_TEXT_FORMAT=Object.freeze({
  type:'json_schema',name:'image_translation_text_v1',strict:true,
  schema:{type:'object',properties:{original:{type:'string'},translation:{type:'string'},source_language:{type:'string'}},required:['original','translation','source_language'],additionalProperties:false}
});

export const IMAGE_TYPESET_FORMAT=Object.freeze({
  type:'json_schema',name:'image_translation_typeset_v1',strict:true,
  schema:{
    type:'object',
    properties:{
      original:{type:'string'},
      translation:{type:'string'},
      source_language:{type:'string'},
      regions:{
        type:'array',
        items:{
          type:'object',
          properties:{
            box:{type:'array',minItems:4,maxItems:4,items:{type:'number'}},
            original:{type:'string'},
            translation:{type:'string'},
            align:{type:'string',enum:['left','center','right']},
            color:{type:'string'}
          },
          required:['box','original','translation','align','color'],
          additionalProperties:false
        }
      }
    },
    required:['original','translation','source_language','regions'],
    additionalProperties:false
  }
});

export function formatUnsupported(error){
  if(error?.details?.status!==400)return false;
  const param=error.details.param;
  return ['unsupported_parameter','unsupported_value','unsupported_feature','invalid_request_error','http_400'].includes(error.code)&&typeof param==='string'&&['text','text.format','text.format.type'].includes(param);
}

export const refusedErrorCodes=new Set(['content_policy_violation','content_filter','safety_violation','model_refused','request_refused']);
