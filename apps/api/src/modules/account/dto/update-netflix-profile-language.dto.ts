import { IsArray, IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class UpdateNetflixProfileLanguageDto {
  @IsString()
  @IsNotEmpty({ message: 'profileGuid wajib diisi' })
  profileGuid: string;

  @IsString()
  @IsNotEmpty({ message: 'primaryLanguage wajib diisi' })
  primaryLanguage: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  secondaryLanguages?: string[];
}
