import { IsArray, IsString } from 'class-validator';

export class AssignProductsCategoryDto {
  @IsArray()
  @IsString({ each: true })
  product_ids: string[];
}
