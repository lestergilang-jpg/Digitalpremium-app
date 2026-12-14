import {
  Column,
  DataType,
  ForeignKey,
  Model,
  PrimaryKey,
  Table,
} from 'sequelize-typescript';
import { ProductCategory } from './product-category.model';
import { Product } from './product.model';

@Table({ tableName: 'product_category_map', timestamps: false })
export class ProductCategoryMap extends Model {
  @PrimaryKey
  @ForeignKey(() => Product)
  @Column(DataType.BIGINT)
  declare product_id: string;

  @PrimaryKey
  @ForeignKey(() => ProductCategory)
  @Column(DataType.BIGINT)
  declare category_id: string;
}
